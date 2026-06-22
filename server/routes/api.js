'use strict';

/**
 * api.js — REST API router
 *
 * Spec §1: Virtual double mapping — public sees "single" | "double",
 *          backend allocates to double_a or double_b
 * Spec §4: Dashboard with per-source analytics
 * Spec §6: OTA Channels admin endpoints (list, update URLs, verify, sync)
 */

const express = require('express');
const jwt     = require('jsonwebtoken');
const bcrypt  = require('bcryptjs');
const { normalizePhone, VALID_KEYS, VALID_SOURCES } = require('../db');
const icalSync = require('../services/icalSync');

/* ─────────────────────────────────────────────────────────────────────
   AUTH MIDDLEWARE
───────────────────────────────────────────────────────────────────── */
function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token  = header.startsWith('Bearer ') ? header.slice(7)
               : (req.cookies && req.cookies.admin_token);
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.admin = jwt.verify(token, process.env.JWT_SECRET || 'dev-secret');
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/* ─────────────────────────────────────────────────────────────────────
   HELPERS
───────────────────────────────────────────────────────────────────── */
function toDateStr(d) {
  return d.toISOString().split('T')[0];
}

/**
 * Resolve public room key → physical inventory key(s)
 * "single"   → ['single']
 * "double"   → ['double_a', 'double_b']  (virtual)
 * "double_a" → ['double_a']  (admin/direct access)
 * "double_b" → ['double_b']  (admin/direct access)
 */
function resolveRoomKeys(room) {
  if (room === 'single')   return ['single'];
  if (room === 'double')   return ['double_a', 'double_b'];
  if (room === 'double_a') return ['double_a'];
  if (room === 'double_b') return ['double_b'];
  if (room === 'all')      return VALID_KEYS;
  return null;
}

/* Compute per-source booking stats from reservations store */
function computeSourceStats(store) {
  const stats = { airbnb: 0, booking: 0, agoda: 0, website: 0, manual: 0 };
  store.reservations.forEach(r => {
    if (stats[r.source] !== undefined) stats[r.source]++;
    else stats[r.source] = 1;
  });
  store.calendar_blocks.forEach(() => { stats.manual++; });
  return stats;
}

/* Compute booked nights in last 30 days across reservations + manual blocks */
function computeBookedNights30d(store) {
  const now      = new Date();
  const monthAgo = new Date(now);
  monthAgo.setDate(monthAgo.getDate() - 30);
  const since = toDateStr(monthAgo);

  let nights = 0;
  const allBlocks = [
    ...store.reservations.map(r => ({ start: r.check_in,    end: r.check_out })),
    ...store.calendar_blocks.map(b => ({ start: b.start_date, end: b.end_date }))
  ];
  allBlocks.forEach(b => {
    if (b.end >= since) {
      const s = new Date(b.start + 'T12:00:00Z');
      const e = new Date(b.end   + 'T12:00:00Z');
      nights += Math.max(1, Math.ceil((e - s) / 86400000) + 1);
    }
  });
  return nights;
}

/* ─────────────────────────────────────────────────────────────────────
   ROUTER FACTORY
───────────────────────────────────────────────────────────────────── */
function createApiRouter(db) {
  const router = express.Router();

  /* ══════════════════════════════════════════════════════════════════
     PUBLIC ENDPOINTS
  ══════════════════════════════════════════════════════════════════ */

  /* ── Auth ─────────────────────────────────────────────────────── */
  router.post('/auth/login', function (req, res) {
    const phone    = normalizePhone(req.body.phone);
    const password = req.body.password || '';
    if (!phone || !password) return res.status(400).json({ error: 'Phone and password required' });

    const user = db.prepare('SELECT * FROM admin_users WHERE phone = ?').get(phone);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid phone number or password' });
    }
    const token = jwt.sign(
      { id: user.id, phone: user.phone },
      process.env.JWT_SECRET || 'dev-secret',
      { expiresIn: '12h' }
    );
    res.json({ token, phone: user.phone });
  });

  router.get('/auth/me', authMiddleware, function (req, res) {
    res.json({ phone: req.admin.phone });
  });

  /* ── Availability check (spec §1 virtual double mapping) ─────── */
  router.get('/availability/check', function (req, res) {
    const { room, checkin, checkout } = req.query;
    if (!room || !checkin || !checkout) {
      return res.status(400).json({ error: 'room, checkin, and checkout are required' });
    }
    if (checkout <= checkin) {
      return res.status(400).json({ error: 'checkout must be after checkin' });
    }

    const keys = resolveRoomKeys(room);
    if (!keys) {
      return res.status(400).json({ error: 'Invalid room. Use: single, double, double_a, double_b' });
    }

    const available = icalSync.isRangeAvailable(db, keys, checkin, checkout);

    // For virtual double, also return which physical unit is free
    let allocatedUnit = null;
    if (room === 'double' && available) {
      allocatedUnit = icalSync.allocateDoubleRoom(db, checkin, checkout);
    }

    res.json({ available, room, checkin, checkout, allocatedUnit });
  });

  /* ── Calendar ─────────────────────────────────────────────────── */
  router.get('/calendar', function (req, res) {
    const product = req.query.room || 'all';
    const year    = parseInt(req.query.year,  10);
    const month   = parseInt(req.query.month, 10);
    if (!year || isNaN(month)) {
      return res.status(400).json({ error: 'year and month (0-11) required' });
    }
    // Allow both public labels (single/double) and admin labels (double_a/double_b/all)
    const days = icalSync.getCalendarStatus(db, product, year, month);
    res.json({ year, month, room: product, days });
  });

  /* ── Public blocks (for calendar display) ────────────────────── */
  router.get('/blocks', function (req, res) {
    const product = req.query.room || 'all';
    const keys    = resolveRoomKeys(product) || VALID_KEYS;
    const blocks  = [];
    keys.forEach(key => {
      icalSync.getBlocksForInventory(db, key).forEach(b => blocks.push(b));
    });
    res.json({ blocks });
  });

  /* ── Public rates ─────────────────────────────────────────────── */
  router.get('/rates', function (req, res) {
    const rows = db.prepare('SELECT * FROM inventory ORDER BY id').all();
    res.json({ rates: rows });
  });

  /* ── Health ───────────────────────────────────────────────────── */
  router.get('/health', function (req, res) {
    res.json({ ok: true, time: new Date().toISOString(), version: '2.0.0' });
  });

  /* ── Sync status (public, last 20 logs) ──────────────────────── */
  router.get('/sync/status', function (req, res) {
    const logs = db.prepare('SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 20').all();
    res.json({ logs });
  });

  /* ══════════════════════════════════════════════════════════════════
     ADMIN ENDPOINTS — all require auth
  ══════════════════════════════════════════════════════════════════ */
  router.use('/admin', authMiddleware);

  /* ── Dashboard with per-source analytics (spec §6) ───────────── */
  router.get('/admin/dashboard', function (req, res) {
    const store     = db.store;
    const inventory = db.prepare('SELECT * FROM inventory ORDER BY id').all();
    const logs      = db.prepare('SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 50').all();

    // All reservations + manual blocks for recent blocks display
    const allReservations = store.reservations
      .slice().sort((a, b) => b.check_in.localeCompare(a.check_in))
      .slice(0, 30)
      .map(r => ({
        id:            r.id,
        inventory_key: r.room_id,
        start_date:    r.check_in,
        end_date:      r.check_out,
        source:        r.source,
        summary:       r.summary,
        reservation_uid: r.reservation_uid
      }));

    const manualBlocks = store.calendar_blocks
      .slice().sort((a, b) => b.start_date.localeCompare(a.start_date))
      .slice(0, 30)
      .map(b => ({
        id:            b.id,
        inventory_key: b.inventory_key,
        start_date:    b.start_date,
        end_date:      b.end_date,
        source:        'manual',
        summary:       b.summary
      }));

    const recentBlocks = [...allReservations, ...manualBlocks]
      .sort((a, b) => b.start_date.localeCompare(a.start_date))
      .slice(0, 30);

    // Analytics
    const sourceStats    = computeSourceStats(store);
    const bookedNights30d = computeBookedNights30d(store);

    res.json({
      // Legacy fields (admin dashboard backward compat)
      totalBlocks:      store.reservations.length + store.calendar_blocks.length,
      totalReservations: store.reservations.length,
      totalManualBlocks: store.calendar_blocks.length,
      bookedNights30d,
      activeUnits:      inventory.length,
      // Per-source breakdown (spec §6)
      sourceStats,
      inventory,
      recentBlocks,
      syncLogs: logs
    });
  });

  /* ── Inventory list ───────────────────────────────────────────── */
  router.get('/admin/inventory', function (req, res) {
    res.json({ inventory: db.prepare('SELECT * FROM inventory ORDER BY id').all() });
  });

  /* ── Update inventory pricing ─────────────────────────────────── */
  router.put('/admin/inventory/:key', function (req, res) {
    const key  = req.params.key;
    const body = req.body;

    if (!VALID_KEYS.includes(key)) {
      return res.status(400).json({ error: `Invalid key. Use: ${VALID_KEYS.join(', ')}` });
    }
    const row = db.prepare('SELECT * FROM inventory WHERE key = ?').get(key);
    if (!row) return res.status(404).json({ error: 'Inventory not found' });

    function v(field) {
      return (body[field] !== undefined && body[field] !== null) ? Number(body[field]) : null;
    }

    db.prepare(`UPDATE inventory SET nightly_price = COALESCE(?, nightly_price), byo_discount = COALESCE(?, byo_discount), short_weekly = COALESCE(?, short_weekly), long_weekly = COALESCE(?, long_weekly), vlong_weekly = COALESCE(?, vlong_weekly), nightly_price_2 = COALESCE(?, nightly_price_2), base_weekly_2 = COALESCE(?, base_weekly_2), short_weekly_2 = COALESCE(?, short_weekly_2), long_weekly_2 = COALESCE(?, long_weekly_2), vlong_weekly_2 = COALESCE(?, vlong_weekly_2), cleaning_fee = COALESCE(?, cleaning_fee), linen_fee = COALESCE(?, linen_fee), pet_fee = COALESCE(?, pet_fee), min_stay = COALESCE(?, min_stay), max_stay = COALESCE(?, max_stay), updated_at = datetime('now') WHERE key = ?`).run(
      v('nightly_price'), v('byo_discount'),
      v('short_weekly'),  v('long_weekly'),  v('vlong_weekly'),
      v('nightly_price_2'), v('base_weekly_2'),
      v('short_weekly_2'),  v('long_weekly_2'),  v('vlong_weekly_2'),
      v('cleaning_fee'),    v('linen_fee'),       v('pet_fee'),
      v('min_stay'),        v('max_stay'),
      key
    );

    res.json({ inventory: db.prepare('SELECT * FROM inventory WHERE key = ?').get(key) });
  });

  /* ── Manual calendar blocks ───────────────────────────────────── */
  router.post('/admin/blocks', function (req, res) {
    const { inventory_key, start_date, end_date, summary } = req.body;
    if (!inventory_key || !start_date || !end_date) {
      return res.status(400).json({ error: 'inventory_key, start_date, end_date required' });
    }
    if (!VALID_KEYS.includes(inventory_key)) {
      return res.status(400).json({ error: `Invalid inventory_key. Use: ${VALID_KEYS.join(', ')}` });
    }
    const inv = db.prepare('SELECT key FROM inventory WHERE key = ?').get(inventory_key);
    if (!inv) return res.status(400).json({ error: 'Invalid inventory_key' });

    const result = db.prepare('INSERT INTO calendar_blocks').run(
      inventory_key, start_date, end_date, 'manual', summary || 'Manual block'
    );
    res.status(201).json({
      block: db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(result.lastInsertRowid)
    });
  });

  router.delete('/admin/blocks/:id', function (req, res) {
    const id    = parseInt(req.params.id, 10);
    const block = db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(id);
    if (!block) return res.status(404).json({ error: 'Block not found' });
    db.prepare('DELETE FROM calendar_blocks WHERE id = ?').run(id);
    res.json({ deleted: id });
  });

  /* ── Reservations (OTA) ───────────────────────────────────────── */
  router.get('/admin/reservations', function (req, res) {
    const room   = req.query.room;
    const source = req.query.source;
    const limit  = Math.min(parseInt(req.query.limit, 10) || 100, 500);
    const store  = db.store;

    let list = store.reservations.slice();
    if (room   && VALID_KEYS.includes(room))   list = list.filter(r => r.room_id === room);
    if (source && VALID_SOURCES.includes(source)) list = list.filter(r => r.source === source);

    list = list.sort((a, b) => b.check_in.localeCompare(a.check_in)).slice(0, limit);
    res.json({ reservations: list, total: list.length });
  });

  router.delete('/admin/reservations/:id', function (req, res) {
    const id = parseInt(req.params.id, 10);
    const r  = db.store.reservations.find(r => r.id === id);
    if (!r) return res.status(404).json({ error: 'Reservation not found' });
    db.prepare('DELETE FROM reservations WHERE id = ?').run(id);
    res.json({ deleted: id });
  });

  /* ── iCal sync — trigger all platforms (spec §6) ─────────────── */
  router.post('/admin/sync', function (req, res) {
    // Optional: sync specific room + platform only
    const { room, platform } = req.body || {};

    let syncPromise;
    if (room && platform) {
      // Single feed sync
      const feeds = db.OTA_FEEDS;
      if (!feeds || !feeds[room] || !feeds[room][platform]) {
        return res.status(400).json({ error: `No feed configured for ${room}/${platform}` });
      }
      syncPromise = icalSync.syncOneFeed(db, room, platform, feeds[room][platform])
        .then(r => [r]);
    } else {
      // All 9 feeds
      syncPromise = icalSync.syncAllFeeds(db);
    }

    syncPromise
      .then(results => res.json({ results, synced: results.length }))
      .catch(err => res.status(500).json({ error: err.message }));
  });

  router.get('/admin/sync-logs', function (req, res) {
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
    const logs  = db.prepare(`SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT ${limit}`).all();
    res.json({ logs });
  });

  /* ══════════════════════════════════════════════════════════════════
     OTA CHANNELS ADMIN (spec §6)
     GET  /admin/ota-channels          — list all rooms + feed URLs
     PUT  /admin/ota-channels/:roomId  — update feed URLs for a room
     POST /admin/ota-channels/verify   — test-fetch a single feed URL
     POST /admin/ota-channels/sync     — alias for full sync
  ══════════════════════════════════════════════════════════════════ */

  /* List all OTA channel configurations */
  router.get('/admin/ota-channels', function (req, res) {
    const channels = VALID_KEYS.map(key => {
      const inv   = db.prepare('SELECT * FROM inventory WHERE key = ?').get(key);
      const feeds = (inv && inv.ical_urls) ? inv.ical_urls : (db.OTA_FEEDS[key] || {});
      const store = db.store;

      // Count reservations per platform for this room
      const stats = { airbnb: 0, booking: 0, agoda: 0 };
      store.reservations
        .filter(r => r.room_id === key)
        .forEach(r => { if (stats[r.source] !== undefined) stats[r.source]++; });

      // Last sync time per platform
      const lastSync = {};
      ['airbnb', 'booking', 'agoda'].forEach(platform => {
        const log = store.sync_logs
          .filter(l => l.room_id === key && l.platform === platform)
          .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        lastSync[platform] = log ? { status: log.status, time: log.created_at, found: log.events_found } : null;
      });

      return {
        room_id:   key,
        name:      inv ? inv.name    : key,
        ota_name:  inv ? inv.ota_name : key,
        feeds,
        stats,
        lastSync
      };
    });

    res.json({ channels });
  });

  /* Update iCal feed URLs for a room */
  router.put('/admin/ota-channels/:roomId', function (req, res) {
    const roomId = req.params.roomId;
    if (!VALID_KEYS.includes(roomId)) {
      return res.status(400).json({ error: `Invalid room. Use: ${VALID_KEYS.join(', ')}` });
    }

    const { airbnb, booking, agoda } = req.body;
    const inv = db.prepare('SELECT * FROM inventory WHERE key = ?').get(roomId);
    if (!inv) return res.status(404).json({ error: 'Room not found' });

    const current = inv.ical_urls || db.OTA_FEEDS[roomId] || {};
    const updated = {
      airbnb:  airbnb  || current.airbnb,
      booking: booking || current.booking,
      agoda:   agoda   || current.agoda
    };

    db.prepare('UPDATE inventory SET ical_urls = ? WHERE key = ?').run(JSON.stringify(updated), roomId);

    // Also update the in-memory OTA_FEEDS so next sync uses new URLs
    if (db.OTA_FEEDS[roomId]) {
      Object.assign(db.OTA_FEEDS[roomId], updated);
    }

    res.json({ room_id: roomId, feeds: updated });
  });

  /* Verify a single feed URL — fetch it and report event count */
  router.post('/admin/ota-channels/verify', async function (req, res) {
    const { url, room_id, platform } = req.body;
    if (!url) return res.status(400).json({ error: 'url required' });

    try {
      const events = await icalSync.fetchAndParseIcal(url);
      res.json({
        ok:       true,
        url,
        room_id:  room_id  || null,
        platform: platform || null,
        events_found: events.length,
        sample: events.slice(0, 3).map(e => ({ uid: e.uid, start: e.start, end: e.end }))
      });
    } catch (err) {
      res.status(200).json({
        ok:       false,
        url,
        room_id:  room_id  || null,
        platform: platform || null,
        error:    err.message
      });
    }
  });

  /* Trigger live sync — alias for /admin/sync with all feeds */
  router.post('/admin/ota-channels/sync', function (req, res) {
    icalSync.syncAllFeeds(db)
      .then(results => res.json({ results, synced: results.length }))
      .catch(err => res.status(500).json({ error: err.message }));
  });

  return router;
}

module.exports = { createApiRouter, authMiddleware };
