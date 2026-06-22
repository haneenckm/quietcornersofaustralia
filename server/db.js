'use strict';

const fs   = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'data', 'store.json');

/* ─────────────────────────────────────────────────────────────────────────
   OTA CHANNEL DEFINITIONS — source of truth for all iCal feed URLs
   Spec §2: 3 rooms × 3 platforms = 9 feeds
───────────────────────────────────────────────────────────────────────── */
const OTA_FEEDS = {
  single: {
    airbnb:  'https://www.airbnb.com.au/calendar/ical/1710639122589263458.ics?t=5f65b7a8e7994a4d9d25376d5c45e7fb',
    booking: 'https://ical.booking.com/v1/export?t=8c23ae93-1e75-48d5-9951-f48ec9b5891d',
    agoda:   'https://ycs.agoda.com/en-us/api/ari/icalendar?key=nNltBwMiymbf4hN9O6IYgl103WQB7RZb'
  },
  double_a: {
    airbnb:  'https://www.airbnb.com.au/calendar/ical/1710684737054424829.ics?t=f509531f49014ad69384420036154e20',
    booking: 'https://ical.booking.com/v1/export?t=ee090f2e-c27b-428a-a158-faf064c20540',
    agoda:   'https://ycs.agoda.com/en-us/api/ari/icalendar?key=MrxoGw%2fsBuZ3F%2fc%2fY1jU0sHf79zSylZs'
  },
  double_b: {
    airbnb:  'https://www.airbnb.com.au/calendar/ical/1710687048646784613.ics?t=1332e77875754e418bf7b78c05d20604',
    booking: 'https://ical.booking.com/v1/export?t=57d9b62d-fbb6-4b2c-8ce6-40dcc03b7150',
    agoda:   'https://ycs.agoda.com/en-us/api/ari/icalendar?key=xC%2fVb9q5WdAHiajYq%2bJ%2bewC%2bvRjAVsCE'
  }
};

const VALID_SOURCES = ['airbnb', 'booking', 'agoda', 'website', 'manual'];
const VALID_KEYS    = ['single', 'double_a', 'double_b'];

/* ─────────────────────────────────────────────────────────────────────────
   DEFAULT STORE SCHEMA
   Tables: admin_users, inventory, reservations, sync_logs
───────────────────────────────────────────────────────────────────────── */
const DEFAULT_STORE = {
  admin_users:  [],
  inventory:    [],
  reservations: [],   // spec §4 — replaces calendar_blocks for OTA data
  calendar_blocks: [], // kept for manual host blocks backward compat
  sync_logs:    [],
  _seq: { reservations: 0, calendar_blocks: 0, sync_logs: 0, admin_users: 0 }
};

function loadStore() {
  if (!fs.existsSync(DB_PATH)) return JSON.parse(JSON.stringify(DEFAULT_STORE));
  const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  // migrate: ensure reservations table exists
  if (!raw.reservations) raw.reservations = [];
  if (!raw._seq) raw._seq = {};
  if (!raw._seq.reservations) raw._seq.reservations = 0;
  return raw;
}

function saveStore(store) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2));
}

/* ─────────────────────────────────────────────────────────────────────────
   DB FACTORY
───────────────────────────────────────────────────────────────────────── */
function createDb() {
  let store = loadStore();

  function persist() { saveStore(store); }

  function nextId(table) {
    store._seq[table] = (store._seq[table] || 0) + 1;
    return store._seq[table];
  }

  return {
    store,
    persist,
    OTA_FEEDS,
    VALID_SOURCES,
    VALID_KEYS,
    prepare(sql) {
      return {
        get(...params)  { return runQuery(store, sql, params, 'get'); },
        all(...params)  { return runQuery(store, sql, params, 'all'); },
        run(...params)  { const r = runQuery(store, sql, params, 'run'); persist(); return r; }
      };
    },
    transaction(fn) {
      return function () { const r = fn(); persist(); return r; };
    },
    nextId
  };
}

/* ─────────────────────────────────────────────────────────────────────────
   QUERY ROUTER — maps SQL-like strings to in-memory JSON operations
───────────────────────────────────────────────────────────────────────── */
function runQuery(store, sql, params, mode) {
  const s = sql.replace(/\s+/g, ' ').trim();

  /* ── admin_users ──────────────────────────────────────────────────── */
  if (/^SELECT COUNT\(\*\)/i.test(s) && /FROM admin_users/i.test(s)) {
    return mode === 'get' ? { n: store.admin_users.length } : store.admin_users.length;
  }
  if (/^INSERT INTO admin_users/i.test(s)) {
    const id = (store._seq.admin_users = (store._seq.admin_users || 0) + 1);
    store.admin_users.push({ id, phone: params[0], password_hash: params[1], created_at: new Date().toISOString() });
    return { lastInsertRowid: id };
  }
  if (/SELECT \* FROM admin_users WHERE phone/i.test(s)) {
    const user = store.admin_users.find(u => u.phone === params[0]);
    return mode === 'get' ? user : [user].filter(Boolean);
  }

  /* ── inventory ────────────────────────────────────────────────────── */
  if (/^SELECT COUNT\(\*\)/i.test(s) && /FROM inventory/i.test(s)) {
    return mode === 'get' ? { n: store.inventory.length } : store.inventory.length;
  }
  if (/^INSERT INTO inventory/i.test(s)) {
    const p = params[0] && typeof params[0] === 'object' ? params[0] : null;
    if (p) {
      const id = store.inventory.length + 1;
      store.inventory.push(Object.assign({ id, updated_at: new Date().toISOString() }, p));
      return { lastInsertRowid: id };
    }
  }
  if (/SELECT \* FROM inventory WHERE key/i.test(s)) {
    const inv = store.inventory.find(i => i.key === params[0]);
    return mode === 'get' ? inv : [inv].filter(Boolean);
  }
  if (/SELECT \* FROM inventory ORDER BY id/i.test(s)) {
    return mode === 'get' ? store.inventory[0] : store.inventory.slice();
  }
  if (/SELECT key FROM inventory WHERE key/i.test(s)) {
    const inv = store.inventory.find(i => i.key === params[0]);
    return mode === 'get' ? (inv ? { key: inv.key } : undefined) : [];
  }
  if (/^UPDATE inventory SET updated_at/i.test(s)) {
    const inv = store.inventory.find(i => i.key === params[0]);
    if (inv) inv.updated_at = new Date().toISOString();
    return { changes: 1 };
  }
  if (/^UPDATE inventory SET/i.test(s) && /nightly_price/i.test(s)) {
    const key = params[params.length - 1];
    const inv = store.inventory.find(i => i.key === key);
    if (inv) {
      const fields = [
        'nightly_price','byo_discount','short_weekly','long_weekly','vlong_weekly',
        'nightly_price_2','base_weekly_2','short_weekly_2','long_weekly_2','vlong_weekly_2',
        'cleaning_fee','linen_fee','pet_fee','min_stay','max_stay'
      ];
      fields.forEach((f, idx) => { if (params[idx] != null) inv[f] = params[idx]; });
      inv.updated_at = new Date().toISOString();
    }
    return { changes: 1 };
  }
  // Update ical_urls JSON blob
  if (/^UPDATE inventory SET ical_urls/i.test(s)) {
    const key = params[1];
    const inv = store.inventory.find(i => i.key === key);
    if (inv) { inv.ical_urls = params[0]; inv.updated_at = new Date().toISOString(); }
    return { changes: 1 };
  }

  /* ── reservations (spec §4) ───────────────────────────────────────── */
  // Upsert by reservation_uid — INSERT OR REPLACE semantics
  if (/^INSERT INTO reservations/i.test(s)) {
    const obj = params[0] && typeof params[0] === 'object' ? params[0] : {
      room_id:         params[0],
      source:          params[1],
      reservation_uid: params[2],
      check_in:        params[3],
      check_out:       params[4],
      summary:         params[5] || 'Booked'
    };
    // Upsert: find existing by UID
    const existIdx = store.reservations.findIndex(r => r.reservation_uid === obj.reservation_uid);
    if (existIdx >= 0) {
      // Update existing (dates may have changed)
      const existing = store.reservations[existIdx];
      existing.check_in    = obj.check_in;
      existing.check_out   = obj.check_out;
      existing.summary     = obj.summary || existing.summary;
      existing.source      = obj.source  || existing.source;
      existing.updated_at  = new Date().toISOString();
      return { lastInsertRowid: existing.id, updated: true };
    }
    const id = (store._seq.reservations = (store._seq.reservations || 0) + 1);
    store.reservations.push(Object.assign({
      id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }, obj));
    return { lastInsertRowid: id, updated: false };
  }
  if (/^DELETE FROM reservations WHERE room_id.*source/i.test(s)) {
    // Delete all OTA reservations for a room+source that are NOT in provided UIDs list
    // params: [room_id, source, [uids_to_keep]]
    const room_id   = params[0];
    const source    = params[1];
    const keepUIDs  = Array.isArray(params[2]) ? params[2] : [];
    const before    = store.reservations.length;
    store.reservations = store.reservations.filter(r =>
      !(r.room_id === room_id && r.source === source && !keepUIDs.includes(r.reservation_uid))
    );
    return { changes: before - store.reservations.length };
  }
  if (/^DELETE FROM reservations WHERE id/i.test(s)) {
    store.reservations = store.reservations.filter(r => r.id !== params[0]);
    return { changes: 1 };
  }
  if (/SELECT \* FROM reservations WHERE reservation_uid/i.test(s)) {
    const r = store.reservations.find(r => r.reservation_uid === params[0]);
    return mode === 'get' ? r : [r].filter(Boolean);
  }
  if (/SELECT \* FROM reservations WHERE room_id/i.test(s) && /ORDER BY check_in/i.test(s)) {
    return store.reservations
      .filter(r => r.room_id === params[0])
      .sort((a, b) => a.check_in.localeCompare(b.check_in));
  }
  if (/SELECT \* FROM reservations ORDER BY/i.test(s)) {
    const limit = s.match(/LIMIT (\d+)/i) ? parseInt(s.match(/LIMIT (\d+)/i)[1], 10) : 200;
    return store.reservations
      .slice()
      .sort((a, b) => b.check_in.localeCompare(a.check_in))
      .slice(0, limit);
  }
  if (/SELECT \* FROM reservations WHERE id/i.test(s)) {
    return mode === 'get'
      ? store.reservations.find(r => r.id === params[0])
      : store.reservations.filter(r => r.id === params[0]);
  }
  // Is a specific night blocked in reservations?
  if (/SELECT 1 FROM reservations WHERE room_id/i.test(s)) {
    const hit = store.reservations.find(r =>
      r.room_id === params[0] && r.check_in <= params[1] && r.check_out >= params[2]
    );
    return mode === 'get' ? (hit ? { 1: 1 } : undefined) : [];
  }

  /* ── calendar_blocks (manual host blocks) ─────────────────────────── */
  if (/^INSERT INTO calendar_blocks/i.test(s)) {
    const id = (store._seq.calendar_blocks = (store._seq.calendar_blocks || 0) + 1);
    if (params.length === 1 && typeof params[0] === 'object') {
      store.calendar_blocks.push(Object.assign({ id, created_at: new Date().toISOString() }, params[0]));
    } else {
      store.calendar_blocks.push({
        id,
        inventory_key: params[0],
        start_date:    params[1],
        end_date:      params[2],
        source:        params[3] || 'manual',
        summary:       params[4] || 'Manual block',
        created_at:    new Date().toISOString()
      });
    }
    return { lastInsertRowid: id };
  }
  if (/^DELETE FROM calendar_blocks WHERE id/i.test(s)) {
    store.calendar_blocks = store.calendar_blocks.filter(b => b.id !== params[0]);
    return { changes: 1 };
  }
  if (/SELECT id, inventory_key, start_date, end_date, source, summary\s+FROM calendar_blocks WHERE inventory_key/i.test(s)) {
    return store.calendar_blocks
      .filter(b => b.inventory_key === params[0])
      .sort((a, b) => a.start_date.localeCompare(b.start_date));
  }
  if (/SELECT \* FROM calendar_blocks ORDER BY start_date DESC/i.test(s)) {
    const limit = s.match(/LIMIT (\d+)/i) ? parseInt(s.match(/LIMIT (\d+)/i)[1], 10) : 100;
    return store.calendar_blocks
      .slice()
      .sort((a, b) => b.start_date.localeCompare(a.start_date))
      .slice(0, limit);
  }
  if (/SELECT \* FROM calendar_blocks WHERE id/i.test(s)) {
    return mode === 'get'
      ? store.calendar_blocks.find(b => b.id === params[0])
      : store.calendar_blocks.filter(b => b.id === params[0]);
  }
  if (/SELECT 1 FROM calendar_blocks WHERE inventory_key/i.test(s)) {
    const hit = store.calendar_blocks.find(b =>
      b.inventory_key === params[0] && b.start_date <= params[1] && b.end_date >= params[2]
    );
    return mode === 'get' ? (hit ? { 1: 1 } : undefined) : [];
  }

  /* ── sync_logs (spec §4 — room_id, platform columns) ─────────────── */
  if (/^INSERT INTO sync_logs/i.test(s)) {
    const id = (store._seq.sync_logs = (store._seq.sync_logs || 0) + 1);
    // Support both old (inventory_key,status,message,count) and new (room_id,platform,found,imported,status,message)
    if (typeof params[0] === 'object' && params[0] !== null) {
      store.sync_logs.push(Object.assign({ id, created_at: new Date().toISOString() }, params[0]));
    } else if (params.length >= 6) {
      store.sync_logs.push({
        id,
        room_id:         params[0],
        platform:        params[1],
        events_found:    params[2] || 0,
        events_imported: params[3] || 0,
        status:          params[4],
        message:         params[5] || '',
        created_at:      new Date().toISOString()
      });
    } else {
      // Legacy 4-param (inventory_key, status, message, events_count)
      store.sync_logs.push({
        id,
        room_id:         params[0],
        platform:        'airbnb',
        events_found:    params[3] || 0,
        events_imported: params[3] || 0,
        status:          params[1],
        message:         params[2] || '',
        created_at:      new Date().toISOString()
      });
    }
    return { lastInsertRowid: id };
  }
  if (/SELECT \* FROM sync_logs ORDER BY created_at DESC LIMIT/i.test(s)) {
    const limit = parseInt(s.match(/LIMIT (\d+)/i)[1], 10);
    return store.sync_logs
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  return mode === 'get' ? undefined : [];
}

/* ─────────────────────────────────────────────────────────────────────────
   initDb — seed inventory with full multi-platform iCal URLs
───────────────────────────────────────────────────────────────────────── */
function initDb(db) {
  const store = db.store;

  if (store.inventory.length === 0) {
    store.inventory = [
      {
        id: 1, key: 'single',
        name: 'Single Room',
        ota_name: 'Single Room | Woody House By QCOA',
        public_label: 'Single Room',
        max_guests: 1,
        nightly_price: 100, byo_discount: 25, base_weekly: 700,
        short_weekly: 420, long_weekly: 350, vlong_weekly: 280,
        nightly_price_2: null, base_weekly_2: null,
        short_weekly_2: null, long_weekly_2: null, vlong_weekly_2: null,
        cleaning_fee: 0, linen_fee: 0, pet_fee: 30,
        min_stay: 1, max_stay: 90,
        ical_urls: OTA_FEEDS.single,
        updated_at: new Date().toISOString()
      },
      {
        id: 2, key: 'double_a',
        name: 'Double Room A',
        ota_name: 'Double Room A | Woody House By QCOA',
        public_label: 'Double Room',
        max_guests: 2,
        nightly_price: 120, byo_discount: 35, base_weekly: 840,
        short_weekly: 504, long_weekly: 420, vlong_weekly: 336,
        nightly_price_2: 160, base_weekly_2: 1120,
        short_weekly_2: 672, long_weekly_2: 560, vlong_weekly_2: 448,
        cleaning_fee: 0, linen_fee: 0, pet_fee: 30,
        min_stay: 1, max_stay: 90,
        ical_urls: OTA_FEEDS.double_a,
        updated_at: new Date().toISOString()
      },
      {
        id: 3, key: 'double_b',
        name: 'Double Room B',
        ota_name: 'Double Room B | Woody House By QCOA',
        public_label: 'Double Room',
        max_guests: 2,
        nightly_price: 120, byo_discount: 35, base_weekly: 840,
        short_weekly: 504, long_weekly: 420, vlong_weekly: 336,
        nightly_price_2: 160, base_weekly_2: 1120,
        short_weekly_2: 672, long_weekly_2: 560, vlong_weekly_2: 448,
        cleaning_fee: 0, linen_fee: 0, pet_fee: 30,
        min_stay: 1, max_stay: 90,
        ical_urls: OTA_FEEDS.double_b,
        updated_at: new Date().toISOString()
      }
    ];
  }

  // Migrate existing inventory rows to have ical_urls
  store.inventory.forEach(inv => {
    if (!inv.ical_urls && OTA_FEEDS[inv.key]) {
      inv.ical_urls = OTA_FEEDS[inv.key];
    }
    if (!inv.public_label) {
      inv.public_label = inv.key === 'single' ? 'Single Room' : 'Double Room';
    }
    // Backfill pricing defaults
    const defaults = {
      single:   { nightly: 100, byo: 25, base: 700, s: 420, l: 350, vl: 280, max_g: 1 },
      double_a: { nightly: 120, byo: 35, base: 840, s: 504, l: 420, vl: 336, max_g: 2 },
      double_b: { nightly: 120, byo: 35, base: 840, s: 504, l: 420, vl: 336, max_g: 2 }
    };
    const d = defaults[inv.key];
    if (d) {
      if (typeof inv.nightly_price !== 'number') inv.nightly_price = d.nightly;
      if (typeof inv.byo_discount  !== 'number') inv.byo_discount  = d.byo;
      if (typeof inv.base_weekly   !== 'number') inv.base_weekly   = d.base;
      if (typeof inv.short_weekly  !== 'number') inv.short_weekly  = d.s;
      if (typeof inv.long_weekly   !== 'number') inv.long_weekly   = d.l;
      if (typeof inv.vlong_weekly  !== 'number') inv.vlong_weekly  = d.vl;
      if (typeof inv.max_guests    !== 'number') inv.max_guests    = d.max_g;
    }
  });

  // Seed admin user
  if (store.admin_users.length === 0) {
    const phone    = process.env.ADMIN_PHONE    || '+61402745853';
    const password = process.env.ADMIN_PASSWORD || 'changeme';
    store.admin_users.push({
      id: 1, phone,
      password_hash: bcrypt.hashSync(password, 10),
      created_at: new Date().toISOString()
    });
  }

  if (!store._seq) store._seq = {};
  ['reservations','calendar_blocks','sync_logs','admin_users'].forEach(t => {
    if (!store._seq[t]) store._seq[t] = 0;
  });

  db.persist();
}

function normalizePhone(phone) {
  return String(phone || '').replace(/\s+/g, '').replace(/[^\d+]/g, '');
}

module.exports = { createDb, initDb, normalizePhone, DB_PATH, OTA_FEEDS, VALID_SOURCES, VALID_KEYS };
