const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'comparador.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS stores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cnpj TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    trade_name TEXT,
    address TEXT,
    city TEXT,
    state TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    access_key TEXT UNIQUE NOT NULL,
    uf TEXT,
    raw_qr_url TEXT NOT NULL,
    store_id INTEGER REFERENCES stores(id),
    issued_at TEXT,
    total_amount REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    net_amount REAL NOT NULL DEFAULT 0,
    items_count INTEGER NOT NULL DEFAULT 0,
    payment_method TEXT,
    source_type TEXT DEFAULT 'sefaz',
    raw_html TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS canonical_products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_key TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    category TEXT DEFAULT 'Outros',
    measure TEXT,
    tokens_json TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS product_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alias_key TEXT UNIQUE NOT NULL,
    target_canonical_id INTEGER NOT NULL REFERENCES canonical_products(id) ON DELETE CASCADE,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS receipt_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_id INTEGER NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
    item_index INTEGER NOT NULL,
    product_code TEXT,
    description TEXT NOT NULL,
    normalized_name TEXT NOT NULL,
    canonical_product_id INTEGER REFERENCES canonical_products(id),
    quantity REAL NOT NULL,
    unit TEXT NOT NULL,
    unit_price REAL NOT NULL,
    total_price REAL NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_receipt_items_normalized
    ON receipt_items(normalized_name);
  CREATE INDEX IF NOT EXISTS idx_receipts_store
    ON receipts(store_id);
`);

// Safe migration for existing databases created before canonical_product_id / category
const itemColumns = db.prepare('PRAGMA table_info(receipt_items)').all();
if (!itemColumns.some((col) => col.name === 'canonical_product_id')) {
  db.exec('ALTER TABLE receipt_items ADD COLUMN canonical_product_id INTEGER REFERENCES canonical_products(id);');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_receipt_items_canonical ON receipt_items(canonical_product_id);');

const canonicalColumns = db.prepare('PRAGMA table_info(canonical_products)').all();
if (!canonicalColumns.some((col) => col.name === 'category')) {
  db.exec("ALTER TABLE canonical_products ADD COLUMN category TEXT DEFAULT 'Outros';");
}

module.exports = db;
