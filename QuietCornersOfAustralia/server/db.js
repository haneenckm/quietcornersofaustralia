'use strict';

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'data', 'store.json');

const DEFAULT_STORE = {
  admin_users: [],
  inventory: [],
  calendar_blocks: [],
  sync_logs: [],
  _seq: { calendar_blocks: 0, sync_logs: 0, admin_users: 0 }
};

function loadStore() {
  if (!fs.existsSync(DB_PATH)) return JSON.parse(JSON.stringify(DEFAULT_STORE));
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function saveStore(store) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2));
}

function createDb() {
  let store = loadStore();

  function persist() {
    saveStore(store);
  }

  function nextId(table) {
    store._seq[table] = (store._seq[table] || 0) + 1;
    return store._seq[table];
  }

  return {
    store: store,
    persist: persist,
    prepare(sql) {
      return {
        get(...params) {
          return runQuery(store, sql, params, 'get');
        },
        all(...params) {
          return runQuery(store, sql, params, 'all');
        },
        run(...params) {
          const result = runQuery(store, sql, params, 'run');
          persist();
          return result;
        }
      };
    },
    transaction(fn) {
      return function () {
        const result = fn();
        persist();
        return result;
      };
    },
    nextId: nextId
  };
}

function runQuery(store, sql, params, mode) {
  const s = sql.replace(/\s+/g, ' ').trim();

  if (/^SELECT COUNT\(\*\)/i.test(s) && /FROM inventory/i.test(s)) {
    return mode === 'get' ? { n: store.inventory.length } : store.inventory.length;
  }
  if (/^SELECT COUNT\(\*\)/i.test(s) && /FROM admin_users/i.test(s)) {
    return mode === 'get' ? { n: store.admin_users.length } : store.admin_users.length;
  }

  if (/^INSERT INTO admin_users/i.test(s)) {
    const id = (store._seq.admin_users = (store._seq.admin_users || 0) + 1);
    store.admin_users.push({ id, phone: params[0], password_hash: params[1], created_at: new Date().toISOString() });
    return { lastInsertRowid: id };
  }

  if (/^INSERT INTO inventory/i.test(s)) {
    const p = params[0] && typeof params[0] === 'object' ? params[0] : null;
    if (p) {
      const id = store.inventory.length + 1;
      store.inventory.push(Object.assign({ id, updated_at: new Date().toISOString() }, p));
      return { lastInsertRowid: id };
    }
  }

  if (/^INSERT INTO calendar_blocks/i.test(s)) {
    const id = (store._seq.calendar_blocks = (store._seq.calendar_blocks || 0) + 1);
    if (params.length === 1 && typeof params[0] === 'object') {
      store.calendar_blocks.push(Object.assign({ id, created_at: new Date().toISOString() }, params[0]));
    } else {
      store.calendar_blocks.push({
        id,
        inventory_key: params[0],
        start_date: params[1],
        end_date: params[2],
        source: params.length >= 5 ? params[3] : 'airbnb',
        summary: params.length >= 5 ? (params[4] || '') : (params[3] || ''),
        created_at: new Date().toISOString()
      });
    }
    return { lastInsertRowid: id };
  }

  if (/^INSERT INTO sync_logs/i.test(s)) {
    const id = (store._seq.sync_logs = (store._seq.sync_logs || 0) + 1);
    store.sync_logs.push({
      id,
      inventory_key: params[0],
      status: params[1],
      message: params[2],
      events_count: params[3] || 0,
      created_at: new Date().toISOString()
    });
    return { lastInsertRowid: id };
  }

  if (/^DELETE FROM calendar_blocks WHERE inventory_key/i.test(s)) {
    const before = store.calendar_blocks.length;
    store.calendar_blocks = store.calendar_blocks.filter(function (b) {
      return !(b.inventory_key === params[0] && b.source === 'airbnb');
    });
    return { changes: before - store.calendar_blocks.length };
  }

  if (/^DELETE FROM calendar_blocks WHERE id/i.test(s)) {
    store.calendar_blocks = store.calendar_blocks.filter(function (b) { return b.id !== params[0]; });
    return { changes: 1 };
  }

  if (/^UPDATE inventory SET updated_at/i.test(s)) {
    const inv = store.inventory.find(function (i) { return i.key === params[0]; });
    if (inv) inv.updated_at = new Date().toISOString();
    return { changes: 1 };
  }

  if (/^UPDATE inventory SET/i.test(s) && /nightly_price/i.test(s)) {
    const key = params[params.length - 1];
    const inv = store.inventory.find(function (i) { return i.key === key; });
    if (inv) {
      if (params[0]  != null) inv.nightly_price    = params[0];
      if (params[1]  != null) inv.byo_discount      = params[1];
      if (params[2]  != null) inv.short_weekly      = params[2];
      if (params[3]  != null) inv.long_weekly       = params[3];
      if (params[4]  != null) inv.vlong_weekly      = params[4];
      if (params[5]  != null) inv.nightly_price_2   = params[5];
      if (params[6]  != null) inv.base_weekly_2     = params[6];
      if (params[7]  != null) inv.short_weekly_2    = params[7];
      if (params[8]  != null) inv.long_weekly_2     = params[8];
      if (params[9]  != null) inv.vlong_weekly_2    = params[9];
      if (params[10] != null) inv.cleaning_fee      = params[10];
      if (params[11] != null) inv.linen_fee         = params[11];
      if (params[12] != null) inv.pet_fee           = params[12];
      if (params[13] != null) inv.min_stay          = params[13];
      if (params[14] != null) inv.max_stay          = params[14];
      inv.updated_at = new Date().toISOString();
    }
    return { changes: 1 };
  }

  if (/SELECT \* FROM admin_users WHERE phone/i.test(s)) {
    const user = store.admin_users.find(function (u) { return u.phone === params[0]; });
    return mode === 'get' ? user : [user].filter(Boolean);
  }

  if (/SELECT \* FROM inventory WHERE key/i.test(s)) {
    const inv = store.inventory.find(function (i) { return i.key === params[0]; });
    return mode === 'get' ? inv : [inv].filter(Boolean);
  }

  if (/SELECT \* FROM inventory ORDER BY id/i.test(s)) {
    return mode === 'get' ? store.inventory[0] : store.inventory.slice();
  }

  if (/SELECT key, ical_url FROM inventory/i.test(s)) {
    return store.inventory.filter(function (i) { return i.ical_url; }).map(function (i) {
      return { key: i.key, ical_url: i.ical_url };
    });
  }

  if (/SELECT key FROM inventory WHERE key/i.test(s)) {
    const inv = store.inventory.find(function (i) { return i.key === params[0]; });
    return mode === 'get' ? (inv ? { key: inv.key } : undefined) : [];
  }

  if (/SELECT id, inventory_key, start_date, end_date, source, summary\s+FROM calendar_blocks WHERE inventory_key/i.test(s)) {
    return store.calendar_blocks.filter(function (b) { return b.inventory_key === params[0]; })
      .sort(function (a, b) { return a.start_date.localeCompare(b.start_date); });
  }

  if (/SELECT 1 FROM calendar_blocks/i.test(s)) {
    const hit = store.calendar_blocks.find(function (b) {
      return b.inventory_key === params[0] && b.start_date <= params[1] && b.end_date >= params[2];
    });
    return mode === 'get' ? (hit ? { 1: 1 } : undefined) : [];
  }

  if (/SELECT \* FROM calendar_blocks ORDER BY start_date DESC LIMIT 100/i.test(s)) {
    return store.calendar_blocks.slice().sort(function (a, b) {
      return b.start_date.localeCompare(a.start_date);
    }).slice(0, 100);
  }

  if (/SELECT \* FROM calendar_blocks WHERE id/i.test(s)) {
    return mode === 'get'
      ? store.calendar_blocks.find(function (b) { return b.id === params[0]; })
      : store.calendar_blocks.filter(function (b) { return b.id === params[0]; });
  }

  if (/SELECT \* FROM sync_logs ORDER BY created_at DESC LIMIT/i.test(s)) {
    const limit = parseInt(s.match(/LIMIT (\d+)/i)[1], 10);
    return store.sync_logs.slice().sort(function (a, b) {
      return b.created_at.localeCompare(a.created_at);
    }).slice(0, limit);
  }

  return mode === 'get' ? undefined : [];
}

function initDb(db) {
  const store = db.store;

  if (store.inventory.length === 0) {
    store.inventory = [
      {
        id: 1, key: 'single',
        name: 'Single Room',
        ota_name: 'Single Room | Woody House By QCOA',
        max_guests: 1,
        nightly_price: 100, byo_discount: 25, base_weekly: 700,
        short_weekly: 420, long_weekly: 350, vlong_weekly: 280,
        nightly_price_2: null, base_weekly_2: null,
        short_weekly_2: null, long_weekly_2: null, vlong_weekly_2: null,
        cleaning_fee: 0, linen_fee: 0, pet_fee: 30,
        min_stay: 1, max_stay: 90,
        ical_url: 'https://www.airbnb.com.au/calendar/ical/1710639122589263458.ics?t=5f65b7a8e7994a4d9d25376d5c45e7fb',
        updated_at: new Date().toISOString()
      },
      {
        id: 2, key: 'double_a',
        name: 'Double Room A',
        ota_name: 'Double Room A | Woody House By QCOA',
        max_guests: 2,
        nightly_price: 120, byo_discount: 35, base_weekly: 840,
        short_weekly: 504, long_weekly: 420, vlong_weekly: 336,
        nightly_price_2: 160, base_weekly_2: 1120,
        short_weekly_2: 672, long_weekly_2: 560, vlong_weekly_2: 448,
        cleaning_fee: 0, linen_fee: 0, pet_fee: 30,
        min_stay: 1, max_stay: 90,
        ical_url: 'https://www.airbnb.com.au/calendar/ical/1710684737054424829.ics?t=f509531f49014ad69384420036154e20',
        updated_at: new Date().toISOString()
      },
      {
        id: 3, key: 'double_b',
        name: 'Double Room B',
        ota_name: 'Double Room B | Woody House By QCOA',
        max_guests: 2,
        nightly_price: 120, byo_discount: 35, base_weekly: 840,
        short_weekly: 504, long_weekly: 420, vlong_weekly: 336,
        nightly_price_2: 160, base_weekly_2: 1120,
        short_weekly_2: 672, long_weekly_2: 560, vlong_weekly_2: 448,
        cleaning_fee: 0, linen_fee: 0, pet_fee: 30,
        min_stay: 1, max_stay: 90,
        ical_url: 'https://www.airbnb.com.au/calendar/ical/1710687048646784613.ics?t=1332e77875754e418bf7b78c05d20604',
        updated_at: new Date().toISOString()
      }
    ];
  }

  if (store.admin_users.length === 0) {
    const phone = process.env.ADMIN_PHONE || '+61402745853';
    const password = process.env.ADMIN_PASSWORD || 'changeme';
    store.admin_users.push({
      id: 1,
      phone: phone,
      password_hash: bcrypt.hashSync(password, 10),
      created_at: new Date().toISOString()
    });
  }

  if (!store._seq) store._seq = { calendar_blocks: 0, sync_logs: 0, admin_users: 1 };

  var priceDefaults = { single: 100, double_a: 120, double_b: 120 };
  var weeklyDefaults = {
    single:   { base: 700,  short: 420, long: 350, vlong: 280, byo: 25,
                base2: null, short2: null, long2: null, vlong2: null, nightly2: null,
                cleaning: 0, linen: 0, pet: 30, min_stay: 1, max_stay: 90,
                max_guests: 1 },
    double_a: { base: 840,  short: 504, long: 420, vlong: 336, byo: 35,
                base2: 1120, short2: 672, long2: 560, vlong2: 448, nightly2: 160,
                cleaning: 0, linen: 0, pet: 30, min_stay: 1, max_stay: 90,
                max_guests: 2 },
    double_b: { base: 840,  short: 504, long: 420, vlong: 336, byo: 35,
                base2: 1120, short2: 672, long2: 560, vlong2: 448, nightly2: 160,
                cleaning: 0, linen: 0, pet: 30, min_stay: 1, max_stay: 90,
                max_guests: 2 }
  };

  var otaNames = {
    single:   'Single Room | Woody House By QCOA',
    double_a: 'Double Room A | Woody House By QCOA',
    double_b: 'Double Room B | Woody House By QCOA'
  };

  store.inventory.forEach(function (inv) {
    var defs = weeklyDefaults[inv.key];
    if (typeof inv.nightly_price !== 'number') inv.nightly_price = priceDefaults[inv.key] || 100;
    if (!inv.ota_name) inv.ota_name = otaNames[inv.key] || inv.name;
    if (defs) {
      if (typeof inv.byo_discount  !== 'number') inv.byo_discount  = defs.byo;
      if (typeof inv.base_weekly   !== 'number') inv.base_weekly   = defs.base;
      if (typeof inv.short_weekly  !== 'number') inv.short_weekly  = defs.short;
      if (typeof inv.long_weekly   !== 'number') inv.long_weekly   = defs.long;
      if (typeof inv.vlong_weekly  !== 'number') inv.vlong_weekly  = defs.vlong;
      if (typeof inv.nightly_price_2 === 'undefined') inv.nightly_price_2 = defs.nightly2;
      if (typeof inv.base_weekly_2   === 'undefined') inv.base_weekly_2   = defs.base2;
      if (typeof inv.short_weekly_2  === 'undefined') inv.short_weekly_2  = defs.short2;
      if (typeof inv.long_weekly_2   === 'undefined') inv.long_weekly_2   = defs.long2;
      if (typeof inv.vlong_weekly_2  === 'undefined') inv.vlong_weekly_2  = defs.vlong2;
      if (typeof inv.cleaning_fee !== 'number') inv.cleaning_fee = defs.cleaning;
      if (typeof inv.linen_fee    !== 'number') inv.linen_fee    = defs.linen;
      if (typeof inv.pet_fee      !== 'number') inv.pet_fee      = defs.pet;
      if (typeof inv.min_stay     !== 'number') inv.min_stay     = defs.min_stay;
      if (typeof inv.max_stay     !== 'number') inv.max_stay     = defs.max_stay;
      if (typeof inv.max_guests   !== 'number') inv.max_guests   = defs.max_guests;
    }
  });

  db.persist();
}

function normalizePhone(phone) {
  return String(phone || '').replace(/\s+/g, '').replace(/[^\d+]/g, '');
}

module.exports = { createDb, initDb, normalizePhone, DB_PATH };
