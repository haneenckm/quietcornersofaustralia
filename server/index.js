'use strict';

require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const { createDb, initDb } = require('./db');
const { createApiRouter } = require('./routes/api');
const icalSync = require('./services/icalSync');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const ROOT = path.join(__dirname, '..');

fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });

const db = createDb();
initDb(db);

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.use('/api', createApiRouter(db));

app.get('/admin', function (req, res) {
  res.sendFile(path.join(__dirname, 'admin', 'index.html'));
});

app.use('/admin', express.static(path.join(__dirname, 'admin')));

app.use(express.static(ROOT));

app.get('*', function (req, res, next) {
  if (req.path.startsWith('/api') || req.path.startsWith('/admin')) return next();
  const indexPath = path.join(ROOT, 'index.html');
  if (fs.existsSync(indexPath)) res.sendFile(indexPath);
  else next();
});

function runSync() {
  console.log('[sync] Starting iCal sync…');
  icalSync.syncAllFeeds(db).then(function (results) {
    results.forEach(function (r) {
      console.log('[sync]', r.inventoryKey, r.status, r.events != null ? r.events + ' events' : r.error || '');
    });
  });
}

app.listen(PORT, function () {
  console.log('Quiet Corners server running at http://localhost:' + PORT);
  console.log('Admin dashboard: http://localhost:' + PORT + '/admin');
  runSync();
  const interval = parseInt(process.env.SYNC_INTERVAL_MS, 10) || 900000;
  setInterval(runSync, interval);
});
