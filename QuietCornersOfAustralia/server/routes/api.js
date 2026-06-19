'use strict';

const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { normalizePhone } = require('../db');
const icalSync = require('../services/icalSync');

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.cookies && req.cookies.admin_token);
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  try {
    req.admin = jwt.verify(token, process.env.JWT_SECRET || 'dev-secret');
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function createApiRouter(db) {
  const router = express.Router();

  router.post('/auth/login', function (req, res) {
    const phone = normalizePhone(req.body.phone);
    const password = req.body.password || '';
    if (!phone || !password) return res.status(400).json({ error: 'Phone and password required' });

    const user = db.prepare('SELECT * FROM admin_users WHERE phone = ?').get(phone);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid phone number or password' });
    }

    const token = jwt.sign({ id: user.id, phone: user.phone }, process.env.JWT_SECRET || 'dev-secret', { expiresIn: '12h' });
    res.json({ token, phone: user.phone });
  });

  router.get('/auth/me', authMiddleware, function (req, res) {
    res.json({ phone: req.admin.phone });
  });

  router.get('/availability/check', function (req, res) {
    const room = req.query.room;
    const checkin = req.query.checkin;
    const checkout = req.query.checkout;
    if (!room || !checkin || !checkout) {
      return res.status(400).json({ error: 'room, checkin, and checkout are required' });
    }

    let keys;
    if (room === 'single') keys = ['single'];
    else if (room === 'double') keys = ['double_a', 'double_b'];
    else return res.status(400).json({ error: 'Invalid room' });

    const available = icalSync.isRangeAvailable(db, keys, checkin, checkout);
    res.json({ available, room, checkin, checkout });
  });

  router.get('/calendar', function (req, res) {
    const product = req.query.room || 'all';
    const year = parseInt(req.query.year, 10);
    const month = parseInt(req.query.month, 10);
    if (!year || isNaN(month)) {
      return res.status(400).json({ error: 'year and month (0-11) required' });
    }
    const days = icalSync.getCalendarStatus(db, product, year, month);
    res.json({ year, month, room: product, days });
  });

  router.get('/blocks', function (req, res) {
    const product = req.query.room || 'all';
    let keys = ['single', 'double_a', 'double_b'];
    if (product === 'single') keys = ['single'];
    else if (product === 'double') keys = ['double_a', 'double_b'];

    const blocks = [];
    keys.forEach(function (key) {
      icalSync.getBlocksForInventory(db, key).forEach(function (b) {
        blocks.push(b);
      });
    });
    res.json({ blocks });
  });

  router.get('/rates', function (req, res) {
    const rows = db.prepare('SELECT * FROM inventory ORDER BY id').all();
    res.json({ rates: rows });
  });

  router.get('/health', function (req, res) {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  router.get('/sync/status', function (req, res) {
    const logs = db.prepare(`
      SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 20
    `).all();
    res.json({ logs });
  });

  router.use('/admin', authMiddleware);

  router.get('/admin/dashboard', function (req, res) {
    const blocks = db.prepare('SELECT * FROM calendar_blocks ORDER BY start_date DESC LIMIT 100').all();
    const inventory = db.prepare('SELECT * FROM inventory ORDER BY id').all();
    const logs = db.prepare('SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 50').all();

    const now = new Date();
    const monthAgo = new Date(now);
    monthAgo.setDate(monthAgo.getDate() - 30);
    const since = icalSync.toDateStr(monthAgo);

    let bookedNights = 0;
    blocks.forEach(function (b) {
      if (b.end_date >= since) bookedNights += Math.max(1, Math.ceil((new Date(b.end_date) - new Date(b.start_date)) / 86400000) + 1);
    });

    res.json({
      totalBlocks: blocks.length,
      bookedNights30d: bookedNights,
      inventory,
      recentBlocks: blocks.slice(0, 30),
      syncLogs: logs
    });
  });

  router.get('/admin/inventory', function (req, res) {
    res.json({ inventory: db.prepare('SELECT * FROM inventory ORDER BY id').all() });
  });

  router.put('/admin/inventory/:key', function (req, res) {
    const key = req.params.key;
    const body = req.body;
    const row = db.prepare('SELECT * FROM inventory WHERE key = ?').get(key);
    if (!row) return res.status(404).json({ error: 'Inventory not found' });

    db.prepare(`
      UPDATE inventory SET
        nightly_price = COALESCE(?, nightly_price),
        byo_discount = COALESCE(?, byo_discount),
        short_weekly = COALESCE(?, short_weekly),
        long_weekly = COALESCE(?, long_weekly),
        vlong_weekly = COALESCE(?, vlong_weekly),
        updated_at = datetime('now')
      WHERE key = ?
    `).run(
      body.nightly_price ?? null,
      body.byo_discount ?? null,
      body.short_weekly ?? null,
      body.long_weekly ?? null,
      body.vlong_weekly ?? null,
      key
    );

    res.json({ inventory: db.prepare('SELECT * FROM inventory WHERE key = ?').get(key) });
  });

  router.post('/admin/blocks', function (req, res) {
    const { inventory_key, start_date, end_date, summary } = req.body;
    if (!inventory_key || !start_date || !end_date) {
      return res.status(400).json({ error: 'inventory_key, start_date, end_date required' });
    }
    const inv = db.prepare('SELECT key FROM inventory WHERE key = ?').get(inventory_key);
    if (!inv) return res.status(400).json({ error: 'Invalid inventory_key' });

    const result = db.prepare(`
      INSERT INTO calendar_blocks (inventory_key, start_date, end_date, source, summary)
      VALUES (?, ?, ?, 'manual', ?)
    `).run(inventory_key, start_date, end_date, summary || 'Manual block');

    res.status(201).json({
      block: db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(result.lastInsertRowid)
    });
  });

  router.delete('/admin/blocks/:id', function (req, res) {
    const id = parseInt(req.params.id, 10);
    const block = db.prepare('SELECT * FROM calendar_blocks WHERE id = ?').get(id);
    if (!block) return res.status(404).json({ error: 'Block not found' });
    db.prepare('DELETE FROM calendar_blocks WHERE id = ?').run(id);
    res.json({ deleted: id });
  });

  router.post('/admin/sync', function (req, res) {
    icalSync.syncAllFeeds(db).then(function (results) {
      res.json({ results });
    }).catch(function (err) {
      res.status(500).json({ error: err.message });
    });
  });

  router.get('/admin/sync-logs', function (req, res) {
    const logs = db.prepare('SELECT * FROM sync_logs ORDER BY created_at DESC LIMIT 100').all();
    res.json({ logs });
  });

  return router;
}

module.exports = { createApiRouter, authMiddleware };
