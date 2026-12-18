const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

let dbInstance = null;

function getDbPath() {
  if (process.env.ECOTRACK_DB_PATH) {
    return process.env.ECOTRACK_DB_PATH;
  }
  return path.join(__dirname, '..', '..', 'data', 'ecotrack.db');
}

function initializeDatabase(customPath) {
  const dbPath = customPath || getDbPath();
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      daily_target_kg REAL NOT NULL DEFAULT 10.0,
      household_size INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transportation_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      record_date TEXT NOT NULL,
      vehicle_type TEXT NOT NULL,
      fuel_type TEXT NOT NULL,
      distance_km REAL NOT NULL,
      emission_factor REAL NOT NULL,
      co2e_kg REAL NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS electricity_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      record_date TEXT NOT NULL,
      kwh REAL NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'grid_standard',
      emission_factor REAL NOT NULL,
      co2e_kg REAL NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS water_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      record_date TEXT NOT NULL,
      liters REAL NOT NULL,
      usage_type TEXT NOT NULL DEFAULT 'standard',
      emission_factor REAL NOT NULL,
      co2e_kg REAL NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS waste_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      record_date TEXT NOT NULL,
      category TEXT NOT NULL,
      weight_kg REAL NOT NULL,
      emission_factor REAL NOT NULL,
      co2e_kg REAL NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS emission_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      category TEXT NOT NULL,
      record_id INTEGER,
      record_date TEXT NOT NULL,
      action TEXT NOT NULL,
      co2e_kg REAL NOT NULL,
      delta_kg REAL NOT NULL,
      summary TEXT NOT NULL,
      calculation_breakdown TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_transport_user_date ON transportation_records(user_id, record_date);
    CREATE INDEX IF NOT EXISTS idx_electricity_user_date ON electricity_records(user_id, record_date);
    CREATE INDEX IF NOT EXISTS idx_water_user_date ON water_records(user_id, record_date);
    CREATE INDEX IF NOT EXISTS idx_waste_user_date ON waste_records(user_id, record_date);
    CREATE INDEX IF NOT EXISTS idx_history_user_date ON emission_history(user_id, record_date);
  `);

  ensureDefaultUser(db);
  dbInstance = db;
  return db;
}

function ensureDefaultUser(db) {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount > 0) {
    return;
  }

  db.prepare(`
    INSERT INTO users (name, email, daily_target_kg, household_size)
    VALUES (?, ?, ?, ?)
  `).run('Default User', 'user@ecotrack.local', 10.0, 1);
}

function getDb() {
  if (!dbInstance) {
    return initializeDatabase();
  }
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

module.exports = {
  initializeDatabase,
  getDb,
  closeDb,
  getDbPath
};
