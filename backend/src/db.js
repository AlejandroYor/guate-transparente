/**
 * db.js — SQLite usando node:sqlite (built-in desde Node 22.5)
 * Sin dependencias nativas, sin compilación.
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs   = require('fs');

const DB_PATH = path.join(__dirname, '..', 'data', 'guatetransparente.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS contratos (
    nog             TEXT PRIMARY KEY,
    ministerio      TEXT NOT NULL,
    descripcion     TEXT NOT NULL,
    contratista     TEXT NOT NULL,
    nit             TEXT,
    monto           REAL NOT NULL,
    modalidad       TEXT NOT NULL,
    fecha           TEXT NOT NULL,
    departamento    TEXT,
    estado          TEXT DEFAULT 'vigente',
    url_fuente      TEXT,
    flags           TEXT DEFAULT '[]',
    riesgo          INTEGER DEFAULT 0,
    creado_en       TEXT DEFAULT (datetime('now')),
    actualizado_en  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS contratistas (
    nit                  TEXT PRIMARY KEY,
    nombre               TEXT NOT NULL,
    fecha_registro       TEXT,
    departamento         TEXT,
    estado_sat           TEXT DEFAULT 'activo',
    total_contratos      INTEGER DEFAULT 0,
    monto_total          REAL DEFAULT 0,
    contratos_directos   INTEGER DEFAULT 0,
    licitaciones_ganadas INTEGER DEFAULT 0,
    riesgo               INTEGER DEFAULT 0,
    alertas              TEXT DEFAULT '[]',
    nits_relacionados    TEXT DEFAULT '[]',
    creado_en            TEXT DEFAULT (datetime('now')),
    actualizado_en       TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS alertas (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo            TEXT NOT NULL,
    severidad       TEXT NOT NULL,
    descripcion     TEXT NOT NULL,
    ministerio      TEXT,
    nit             TEXT,
    nogs            TEXT DEFAULT '[]',
    resuelta        INTEGER DEFAULT 0,
    fecha_detectada TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ministerios (
    id              TEXT PRIMARY KEY,
    nombre          TEXT NOT NULL,
    presupuesto     REAL DEFAULT 0,
    ejecutado       REAL DEFAULT 0,
    riesgo          INTEGER DEFAULT 0,
    contratos       INTEGER DEFAULT 0,
    actualizado_en  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS scrape_log (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    fuente        TEXT NOT NULL,
    estado        TEXT NOT NULL,
    registros     INTEGER DEFAULT 0,
    errores       INTEGER DEFAULT 0,
    mensaje       TEXT,
    iniciado_en   TEXT DEFAULT (datetime('now')),
    finalizado_en TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_contratos_ministerio ON contratos(ministerio);
  CREATE INDEX IF NOT EXISTS idx_contratos_nit        ON contratos(nit);
  CREATE INDEX IF NOT EXISTS idx_contratos_riesgo     ON contratos(riesgo DESC);
  CREATE INDEX IF NOT EXISTS idx_contratos_fecha      ON contratos(fecha DESC);
  CREATE INDEX IF NOT EXISTS idx_alertas_severidad    ON alertas(severidad);
`);

/**
 * Helper: ejecutar SELECT y devolver todas las filas.
 * node:sqlite usa .all() pero con una API distinta — aquí lo normalizamos.
 */
function query(sql, ...params) {
  const stmt = db.prepare(sql);
  return stmt.all(...params);
}

/** Helper: ejecutar SELECT y devolver una sola fila. */
function queryOne(sql, ...params) {
  const stmt = db.prepare(sql);
  return stmt.get(...params);
}

/** Helper: ejecutar INSERT/UPDATE/DELETE. */
function run(sql, ...params) {
  const stmt = db.prepare(sql);
  return stmt.run(...params);
}

/** Helper: transacción. */
function transaction(fn) {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { db, query, queryOne, run, transaction };
