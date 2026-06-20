'use strict';

const ical = require('node-ical');

function toDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function parseIcsDate(str) {
  if (!str) return null;
  var clean = str.replace(/[TZ]/g, '').replace(/\D/g, '');
  if (clean.length >= 8) {
    var y = clean.slice(0, 4);
    var mo = clean.slice(4, 6);
    var day = clean.slice(6, 8);
    return new Date(y + '-' + mo + '-' + day + 'T12:00:00');
  }
  return null;
}

function parseIcsText(text) {
  var events = [];
  var blocks = text.split('BEGIN:VEVENT');

  for (var i = 1; i < blocks.length; i++) {
    var block = blocks[i];
    var get = function (key) {
      var re = new RegExp(key + '[^:]*:([^\\r\\n]+)', 'i');
      var m = block.match(re);
      return m ? m[1].trim() : '';
    };

    var start = parseIcsDate(get('DTSTART'));
    var endRaw = get('DTEND');
    var end = parseIcsDate(endRaw) || (start ? new Date(start) : null);
    var summary = get('SUMMARY') || 'Booked';

    if (!start || !end) continue;

    // All-day iCal DTEND is exclusive
    if (/VALUE=DATE/i.test(block) || !/T\d/.test(endRaw)) {
      if (end > start) end.setDate(end.getDate() - 1);
    }
    if (end < start) end = new Date(start);

    events.push({
      start: toDateStr(start),
      end: toDateStr(end),
      summary: summary
    });
  }

  return events;
}

function parseEventDates(event) {
  if (!event || !event.start) return null;
  const start = event.start instanceof Date ? event.start : new Date(event.start);
  let end = event.end instanceof Date ? event.end : new Date(event.end || event.start);
  if (event.datetype === 'date' || (end.getHours() === 0 && end.getMinutes() === 0)) {
    end = new Date(end);
    if (end > start) end.setDate(end.getDate() - 1);
  }
  if (end < start) end = new Date(start);
  return { start: toDateStr(start), end: toDateStr(end), summary: event.summary || 'Booked' };
}

async function fetchIcalEvents(url) {
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, 30000);

  try {
    var res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; QuietCorners-Calendar/1.0)',
        Accept: 'text/calendar,text/plain,*/*'
      },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) throw new Error('HTTP ' + res.status + ' fetching iCal feed');

    var text = await res.text();
    if (!text || text.indexOf('BEGIN:VCALENDAR') === -1) {
      throw new Error('Invalid iCal response from feed URL');
    }

    var events = parseIcsText(text);

    if (!events.length) {
      try {
        var data = ical.sync.parse(text);
        for (var key of Object.keys(data)) {
          var item = data[key];
          if (item.type !== 'VEVENT') continue;
          var parsed = parseEventDates(item);
          if (parsed) events.push(parsed);
        }
      } catch (e) { /* use manual parse result */ }
    }

    return events;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

function syncInventoryFeed(db, inventoryKey, url) {
  const log = db.prepare(`
    INSERT INTO sync_logs (inventory_key, status, message, events_count)
    VALUES (?, ?, ?, ?)
  `);

  return fetchIcalEvents(url)
    .then(function (events) {
      const del = db.prepare("DELETE FROM calendar_blocks WHERE inventory_key = ? AND source = 'airbnb'");
      const ins = db.prepare(`
        INSERT INTO calendar_blocks (inventory_key, start_date, end_date, source, summary)
        VALUES (?, ?, ?, 'airbnb', ?)
      `);

      const tx = db.transaction(function () {
        del.run(inventoryKey);
        events.forEach(function (ev) {
          ins.run(inventoryKey, ev.start, ev.end, 'airbnb', ev.summary);
        });
        db.prepare("UPDATE inventory SET updated_at = datetime('now') WHERE key = ?").run(inventoryKey);
      });
      tx();

      log.run(inventoryKey, 'success', 'Synced ' + events.length + ' events from Airbnb iCal', events.length);
      return { inventoryKey, events: events.length, status: 'success' };
    })
    .catch(function (err) {
      log.run(inventoryKey, 'error', err.message || String(err), 0);
      return { inventoryKey, events: 0, status: 'error', error: err.message };
    });
}

function syncAllFeeds(db) {
  const rows = db.prepare('SELECT key, ical_url FROM inventory WHERE ical_url IS NOT NULL').all();
  return Promise.all(rows.map(function (row) {
    return syncInventoryFeed(db, row.key, row.ical_url);
  }));
}

function getBlocksForInventory(db, inventoryKey) {
  return db.prepare(`
    SELECT id, inventory_key, start_date, end_date, source, summary
    FROM calendar_blocks WHERE inventory_key = ?
    ORDER BY start_date
  `).all(inventoryKey);
}

function isNightBlocked(db, inventoryKey, dateStr) {
  const row = db.prepare(`
    SELECT 1 FROM calendar_blocks
    WHERE inventory_key = ? AND start_date <= ? AND end_date >= ?
    LIMIT 1
  `).get(inventoryKey, dateStr, dateStr);
  return !!row;
}

function eachNight(checkin, checkout, fn) {
  const cur = new Date(checkin + 'T12:00:00');
  const end = new Date(checkout + 'T12:00:00');
  while (cur < end) {
    fn(toDateStr(cur));
    cur.setDate(cur.getDate() + 1);
  }
}

function isRangeAvailable(db, inventoryKeys, checkin, checkout) {
  if (!checkin || !checkout || checkout <= checkin) return false;
  var available = false;
  inventoryKeys.forEach(function (key) {
    var unitFree = true;
    eachNight(checkin, checkout, function (night) {
      if (isNightBlocked(db, key, night)) unitFree = false;
    });
    if (unitFree) available = true;
  });
  return available;
}

function getCalendarStatus(db, product, year, month) {
  var daysInMonth = new Date(year, month + 1, 0).getDate();
  var result = [];

  for (var d = 1; d <= daysInMonth; d++) {
    var dateStr = year + '-' + String(month + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    var status = { date: dateStr, available: true, source: null, unitsFree: 0 };

    if (product === 'single') {
      status.available = !isNightBlocked(db, 'single', dateStr);
      status.unitsFree = status.available ? 1 : 0;
      if (!status.available) status.source = 'airbnb';
    } else if (product === 'double_a') {
      status.available = !isNightBlocked(db, 'double_a', dateStr);
      status.unitsFree = status.available ? 1 : 0;
      if (!status.available) status.source = 'airbnb';
    } else if (product === 'double_b') {
      status.available = !isNightBlocked(db, 'double_b', dateStr);
      status.unitsFree = status.available ? 1 : 0;
      if (!status.available) status.source = 'airbnb';
    } else if (product === 'double') {
      var aFree = !isNightBlocked(db, 'double_a', dateStr);
      var bFree = !isNightBlocked(db, 'double_b', dateStr);
      status.unitsFree = (aFree ? 1 : 0) + (bFree ? 1 : 0);
      status.available = status.unitsFree > 0;
      if (!status.available) status.source = 'airbnb';
      else if (!aFree || !bFree) status.source = 'partial';
    } else {
      var sFree  = !isNightBlocked(db, 'single',   dateStr);
      var da     = !isNightBlocked(db, 'double_a',  dateStr);
      var dbFree = !isNightBlocked(db, 'double_b',  dateStr);
      status.available = sFree || da || dbFree;
      status.unitsFree = (sFree ? 1 : 0) + (da ? 1 : 0) + (dbFree ? 1 : 0);
    }

    result.push(status);
  }
  return result;
}

module.exports = {
  syncAllFeeds,
  syncInventoryFeed,
  getBlocksForInventory,
  isRangeAvailable,
  getCalendarStatus,
  toDateStr,
  eachNight,
  isNightBlocked,
  parseIcsText
};
