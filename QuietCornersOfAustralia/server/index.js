'use strict';

/**
 * server/index.js — Express entry point
 *
 * Spec §3: 15-minute background cron syncing all 9 iCal feeds
 * Spec §5: Graceful startup — sync on boot, then every SYNC_INTERVAL_MS
 */

require('dotenv').config();

const express      = require('express');
const path         = require('path');
const fs           = require('fs');
const cookieParser = require('cookie-parser');
const cors         = require('cors');
const { createDb, initDb } = require('./db');
const { createApiRouter }  = require('./routes/api');
const icalSync             = require('./services/icalSync');

const PORT          = parseInt(process.env.PORT, 10) || 3000;
const ROOT          = path.join(__dirname, '..');
const SYNC_INTERVAL = parseInt(process.env.SYNC_INTERVAL_MS, 10) || 900000; // 15 min default

/* ── Bootstrap ──────────────────────────────────────────────────── */
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });

const db = createDb();
initDb(db);

/* ── Express app ────────────────────────────────────────────────── */
const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(cookieParser());

/* ── API routes ─────────────────────────────────────────────────── */
app.use('/api', createApiRouter(db));

/* ── Admin dashboard (served from server/admin/) ────────────────── */
app.get('/admin', function (req, res) {
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});
app.use('/admin', express.static(path.join(__dirname, 'admin')));

/* ── Static frontend ─────────────────────────────────────────────── */
app.use(express.static(ROOT));

app.get('*', function (req, res, next) {
  if (req.path.startsWith('/api') || req.path.startsWith('/admin')) return next();
  const indexPath = path.join(ROOT, 'index.html');
  if (fs.existsSync(indexPath)) res.sendFile(indexPath);
  else next();
});

/* ─────────────────────────────────────────────────────────────────
   iCAL SYNC CRON (spec §3 — every 15 minutes)
───────────────────────────────────────────────────────────────── */
let syncInProgress = false;

async function runSync(reason) {
  if (syncInProgress) {
    console.log(`[sync] Skipping sync (${reason}) — previous sync still running`);
    return;
  }
  syncInProgress = true;
  console.log(`[sync] Starting iCal sync (${reason}) — ${new Date().toISOString()}`);

  try {
    const results = await icalSync.syncAllFeeds(db);
    let ok = 0, fail = 0;
    results.forEach(r => {
      const label = `${r.roomId || r.room_id}/${r.platform}`;
      if (r.status === 'success') {
        console.log(`[sync] ✓ ${label} — ${r.found} events, ${r.imported} new`);
        ok++;
      } else {
        console.warn(`[sync] ✗ ${label} — ${r.error || 'unknown error'}`);
        fail++;
      }
    });
    console.log(`[sync] Complete — ${ok} succeeded, ${fail} failed`);
  } catch (err) {
    console.error('[sync] Fatal error:', err.message);
  } finally {
    syncInProgress = false;
  }
}

/* ── Start server ────────────────────────────────────────────────── */
app.listen(PORT, function () {
  console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`  Quiet Corners of Australia — PMS v2.0`);
  console.log(`  Server: http://localhost:${PORT}`);
  console.log(`  Admin:  http://localhost:${PORT}/admin`);
  console.log(`  Sync interval: ${SYNC_INTERVAL / 60000} minutes`);
  console.log(`  Platforms: Airbnb, Booking.com, Agoda`);
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`);

  // Initial sync on boot
  runSync('startup');

  // Recurring cron — every 15 minutes (spec §3)
  setInterval(() => runSync('cron'), SYNC_INTERVAL);
});
