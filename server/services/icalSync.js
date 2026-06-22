'use strict';

/**
 * icalSync.js — Multi-platform iCal sync engine
 *
 * Spec §2: Syncs 3 rooms × 3 platforms (Airbnb, Booking.com, Agoda) = 9 feeds
 * Spec §3: Upsert by reservation_uid, cancellation cleanup, robust parsing,
 *          browser-like UA headers to bypass OTA firewalls
 * Spec §4: Writes to `reservations` table (room_id, source, reservation_uid,
 *          check_in, check_out, summary) and `sync_logs` (room_id, platform,
 *          events_found, events_imported, status, message)
 */

/* ── Try to load node-ical for fallback parsing ────────────────────── */
let nodeIcal = null;
try { nodeIcal = require('node-ical'); } catch (_) { /* optional */ }

/* ─────────────────────────────────────────────────────────────────────
   DATE UTILITIES
───────────────────────────────────────────────────────────────────── */
function toDateStr(d) {
  const y   = d.getFullYear();
  const m   = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIcsDateStr(str) {
  if (!str) return null;
  // Handle VALUE=DATE (pure date: 20240601) and datetime (20240601T120000Z)
  const clean = str.replace(/[TZ\s]/g, '').replace(/[^\d]/g, '');
  if (clean.length >= 8) {
    const y   = clean.slice(0, 4);
    const mo  = clean.slice(4, 6);
    const day = clean.slice(6, 8);
    // Use noon UTC to avoid DST boundary issues
    const d = new Date(`${y}-${mo}-${day}T12:00:00Z`);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function isAllDayEvent(block) {
  // VALUE=DATE in DTSTART line, or DTEND has no time component
  return /DTSTART[^:]*:VALUE=DATE/i.test(block) ||
         /DTSTART;VALUE=DATE/i.test(block) ||
         /DTSTART:\d{8}[^T]/i.test(block);
}

/* ─────────────────────────────────────────────────────────────────────
   ROBUST iCAL TEXT PARSER  (spec §3 — fixes 0-events bug)
   Handles:
   - Folded lines (RFC 5545 line folding with CRLF + whitespace)
   - Multiple property parameters (DTSTART;TZID=...:value)
   - VEVENT blocks with any line ending (CRLF or LF)
   - Extracts UID, DTSTART, DTEND, SUMMARY
───────────────────────────────────────────────────────────────────── */
function unfoldLines(text) {
  // RFC 5545 §3.1: unfold CRLF/LF followed by a single whitespace char
  return text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
}

function extractProp(block, name) {
  // Match: NAME, NAME;PARAM=val, NAME;PARAM=val;PARAM2=val2
  // Returns the value part after the first colon
  const re = new RegExp(`^${name}(?:;[^:]+)?:(.+)$`, 'im');
  const m  = block.match(re);
  return m ? m[1].trim() : '';
}

function parseIcsText(rawText) {
  const events = [];
  const text   = unfoldLines(rawText);

  // Split on BEGIN:VEVENT — index 0 is the header
  const vevents = text.split(/BEGIN:VEVENT/i);

  for (let i = 1; i < vevents.length; i++) {
    const block = vevents[i];

    const uidRaw     = extractProp(block, 'UID');
    const startRaw   = extractProp(block, 'DTSTART');
    const endRaw     = extractProp(block, 'DTEND');
    const summaryRaw = extractProp(block, 'SUMMARY') || 'Booked';

    if (!startRaw) continue;

    let startDate = parseIcsDateStr(startRaw);
    if (!startDate) continue;

    let endDate = endRaw ? parseIcsDateStr(endRaw) : new Date(startDate);
    if (!endDate) endDate = new Date(startDate);

    // All-day iCal: DTEND is exclusive (checkout day), subtract one day
    const allDay = isAllDayEvent(block) || (!endRaw.includes('T'));
    if (allDay && endDate > startDate) {
      endDate = new Date(endDate);
      endDate.setDate(endDate.getDate() - 1);
    }
    if (endDate < startDate) endDate = new Date(startDate);

    // Generate a stable UID if one is missing
    const uid = uidRaw || `generated-${toDateStr(startDate)}-${toDateStr(endDate)}-${i}`;

    events.push({
      uid,
      start:   toDateStr(startDate),
      end:     toDateStr(endDate),
      summary: summaryRaw
    });
  }

  return events;
}

/* ─────────────────────────────────────────────────────────────────────
   FALLBACK: node-ical library parser
───────────────────────────────────────────────────────────────────── */
function parseWithNodeIcal(text) {
  if (!nodeIcal) return [];
  try {
    const data   = nodeIcal.sync.parseICS(text);
    const events = [];
    for (const key of Object.keys(data)) {
      const item = data[key];
      if (item.type !== 'VEVENT') continue;
      if (!item.start) continue;

      const start = item.start instanceof Date ? item.start : new Date(item.start);
      let end     = item.end   instanceof Date ? item.end   : new Date(item.end || item.start);

      // All-day: end is exclusive
      if (item.datetype === 'date' || (end.getHours() === 0 && end.getMinutes() === 0 && end > start)) {
        end = new Date(end);
        end.setDate(end.getDate() - 1);
      }
      if (end < start) end = new Date(start);

      const uid = item.uid || `nodeical-${toDateStr(start)}-${toDateStr(end)}`;
      events.push({ uid, start: toDateStr(start), end: toDateStr(end), summary: item.summary || 'Booked' });
    }
    return events;
  } catch (_) {
    return [];
  }
}

/* ─────────────────────────────────────────────────────────────────────
   HTTP FETCH WITH BROWSER-LIKE UA (spec §3 — bypass OTA firewalls)
───────────────────────────────────────────────────────────────────── */
const FETCH_HEADERS = {
  'User-Agent':      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept':          'text/calendar, text/plain, */*',
  'Accept-Language': 'en-AU,en;q=0.9',
  'Cache-Control':   'no-cache',
  'Pragma':          'no-cache'
};

async function fetchIcalText(url) {
  const controller = new AbortController();
  const timer      = setTimeout(() => controller.abort(), 30000);

  try {
    const res = await fetch(url, { headers: FETCH_HEADERS, signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);

    const text = await res.text();
    if (!text || !text.includes('BEGIN:VCALENDAR')) {
      throw new Error(`Invalid iCal response (no BEGIN:VCALENDAR) from ${url}`);
    }
    return text;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchAndParseIcal(url) {
  const text = await fetchIcalText(url);

  // Primary: our robust manual parser
  let events = parseIcsText(text);

  // Fallback: node-ical if primary found nothing
  if (events.length === 0) {
    events = parseWithNodeIcal(text);
  }

  return events;
}

/* ─────────────────────────────────────────────────────────────────────
   SINGLE FEED SYNC — one room × one platform
   Spec §3: upsert by UID, delete cancelled reservations
───────────────────────────────────────────────────────────────────── */
async function syncOneFeed(db, roomId, platform, url) {
  let found = 0, imported = 0;

  try {
    const events = await fetchAndParseIcal(url);
    found = events.length;

    const uidsInFeed = events.map(e => e.uid);

    // Upsert each event
    const upsertStmt = db.prepare('INSERT INTO reservations');
    events.forEach(ev => {
      const result = upsertStmt.run({
        room_id:         roomId,
        source:          platform,
        reservation_uid: ev.uid,
        check_in:        ev.start,
        check_out:       ev.end,
        summary:         ev.summary
      });
      if (!result.updated) imported++;
    });

    // Cleanup: remove reservations from this room+platform not in current feed
    // (handles cancellations/revisions)
    db.prepare('DELETE FROM reservations WHERE room_id AND source').run(roomId, platform, uidsInFeed);

    // Update inventory timestamp
    db.prepare('UPDATE inventory SET updated_at').run(roomId);

    // Log success
    db.prepare('INSERT INTO sync_logs').run({
      room_id:         roomId,
      platform,
      events_found:    found,
      events_imported: imported,
      status:          'success',
      message:         `Synced ${found} events (${imported} new/updated) from ${platform}`
    });

    return { roomId, platform, found, imported, status: 'success' };

  } catch (err) {
    // Log failure
    db.prepare('INSERT INTO sync_logs').run({
      room_id:         roomId,
      platform,
      events_found:    0,
      events_imported: 0,
      status:          'error',
      message:         err.message || String(err)
    });

    return { roomId, platform, found: 0, imported: 0, status: 'error', error: err.message };
  }
}

/* ─────────────────────────────────────────────────────────────────────
   SYNC ALL FEEDS — all 9 combinations (spec §2 + §3)
───────────────────────────────────────────────────────────────────── */
async function syncAllFeeds(db) {
  const { OTA_FEEDS } = db;
  if (!OTA_FEEDS) {
    console.error('[icalSync] db.OTA_FEEDS not found — db.js may need update');
    return [];
  }

  const jobs = [];
  for (const [roomId, platforms] of Object.entries(OTA_FEEDS)) {
    for (const [platform, url] of Object.entries(platforms)) {
      jobs.push(syncOneFeed(db, roomId, platform, url));
    }
  }

  const results = await Promise.allSettled(jobs);
  return results.map(r => r.status === 'fulfilled' ? r.value : { status: 'error', error: r.reason?.message });
}

/* ─────────────────────────────────────────────────────────────────────
   AVAILABILITY HELPERS — now query `reservations` table
   Manual blocks (calendar_blocks) are also checked
───────────────────────────────────────────────────────────────────── */
function isNightBlockedByReservation(db, roomId, dateStr) {
  // Check OTA reservations
  const res = db.prepare('SELECT 1 FROM reservations WHERE room_id').get(roomId, dateStr, dateStr);
  if (res) return true;
  // Check manual host blocks (calendar_blocks table)
  const blk = db.prepare('SELECT 1 FROM calendar_blocks WHERE inventory_key').get(roomId, dateStr, dateStr);
  return !!blk;
}

function isNightBlocked(db, roomId, dateStr) {
  return isNightBlockedByReservation(db, roomId, dateStr);
}

function eachNight(checkin, checkout, fn) {
  const cur = new Date(checkin + 'T12:00:00Z');
  const end = new Date(checkout + 'T12:00:00Z');
  while (cur < end) {
    fn(toDateStr(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
}

function isRangeAvailable(db, roomIds, checkin, checkout) {
  if (!checkin || !checkout || checkout <= checkin) return false;
  return roomIds.some(roomId => {
    let free = true;
    eachNight(checkin, checkout, night => {
      if (isNightBlocked(db, roomId, night)) free = false;
    });
    return free;
  });
}

/* Which physical double room is free for a date range? Returns key or null */
function allocateDoubleRoom(db, checkin, checkout) {
  for (const key of ['double_a', 'double_b']) {
    if (isRangeAvailable(db, [key], checkin, checkout)) return key;
  }
  return null; // both occupied
}

/* ─────────────────────────────────────────────────────────────────────
   CALENDAR STATUS — for public calendar display
   Returns per-day status with source info for colour coding
───────────────────────────────────────────────────────────────────── */
function getDayStatus(db, roomId, dateStr) {
  // Check reservations (OTA)
  const store = db.store;
  const res = store.reservations.find(r =>
    r.room_id === roomId && r.check_in <= dateStr && r.check_out >= dateStr
  );
  if (res) return { available: false, source: res.source, summary: res.summary };

  // Check manual blocks
  const blk = store.calendar_blocks.find(b =>
    b.inventory_key === roomId && b.start_date <= dateStr && b.end_date >= dateStr
  );
  if (blk) return { available: false, source: 'manual', summary: blk.summary };

  return { available: true, source: null, summary: null };
}

function getCalendarStatus(db, product, year, month) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const result      = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    let status    = { date: dateStr, available: true, source: null, summary: null, unitsFree: 0 };

    if (product === 'single') {
      const ds = getDayStatus(db, 'single', dateStr);
      status.available = ds.available;
      status.source    = ds.source;
      status.summary   = ds.summary;
      status.unitsFree = ds.available ? 1 : 0;

    } else if (product === 'double_a' || product === 'double_b') {
      const ds = getDayStatus(db, product, dateStr);
      status.available = ds.available;
      status.source    = ds.source;
      status.summary   = ds.summary;
      status.unitsFree = ds.available ? 1 : 0;

    } else if (product === 'double') {
      // Virtual double — aggregate double_a + double_b
      const dsA = getDayStatus(db, 'double_a', dateStr);
      const dsB = getDayStatus(db, 'double_b', dateStr);
      const free = (dsA.available ? 1 : 0) + (dsB.available ? 1 : 0);
      status.unitsFree = free;
      status.available = free > 0;
      if (!status.available) {
        // Both booked — show the dominant source (prefer external OTA)
        status.source  = dsA.source || dsB.source;
        status.summary = dsA.summary || dsB.summary;
      } else if (free === 1) {
        // One still free, one blocked
        status.source  = dsA.available ? null : dsA.source;
        status.summary = 'partial';
      }

    } else {
      // 'all'
      const dsS  = getDayStatus(db, 'single',   dateStr);
      const dsA  = getDayStatus(db, 'double_a', dateStr);
      const dsB  = getDayStatus(db, 'double_b', dateStr);
      const free = (dsS.available ? 1 : 0) + (dsA.available ? 1 : 0) + (dsB.available ? 1 : 0);
      status.unitsFree = free;
      status.available = free > 0;
      if (!status.available) {
        status.source = dsS.source || dsA.source || dsB.source;
      }
    }

    result.push(status);
  }

  return result;
}

/* ─────────────────────────────────────────────────────────────────────
   GET BLOCKS FOR INVENTORY — returns reservations + manual blocks
   for a given room (used by admin calendar)
───────────────────────────────────────────────────────────────────── */
function getBlocksForInventory(db, roomId) {
  const store = db.store;

  // OTA reservations
  const reservations = store.reservations
    .filter(r => r.room_id === roomId)
    .map(r => ({
      id:            r.id,
      inventory_key: r.room_id,
      start_date:    r.check_in,
      end_date:      r.check_out,
      source:        r.source,
      summary:       r.summary,
      reservation_uid: r.reservation_uid,
      type:          'reservation'
    }));

  // Manual blocks
  const manualBlocks = store.calendar_blocks
    .filter(b => b.inventory_key === roomId)
    .map(b => ({
      id:            b.id,
      inventory_key: b.inventory_key,
      start_date:    b.start_date,
      end_date:      b.end_date,
      source:        'manual',
      summary:       b.summary,
      type:          'manual_block'
    }));

  return [...reservations, ...manualBlocks]
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
}

/* ─────────────────────────────────────────────────────────────────────
   EXPORTS
───────────────────────────────────────────────────────────────────── */
module.exports = {
  syncAllFeeds,
  syncOneFeed,
  fetchAndParseIcal,
  parseIcsText,
  getBlocksForInventory,
  isRangeAvailable,
  allocateDoubleRoom,
  getCalendarStatus,
  isNightBlocked,
  eachNight,
  toDateStr
};
