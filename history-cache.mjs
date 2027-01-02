// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Read-only index of the client's own message history, from Zalo's local
// full-text search database (ftsm_<uid>.db, FTS5 table "searchIndex"). Like
// name-cache.mjs / files-cache.mjs this is a LOCAL FILE read only — no network,
// no Zalo API call, no account risk. The database is copied to a temp file and
// opened read-only; the live Zalo files are never touched.
//
// Unlike the plain databases (Storage.db), ftsm_<uid>.db is SQLCipher-encrypted,
// so node:sqlite cannot read it. We reuse the SQLCipher-enabled sqlite3 binding
// that already ships inside the patched Zalo runtime copy this agent launches
// (located via ZCAP_ZALO_EXE), and open with the client's own key material.
//
// KEY MATERIAL — the active session is read over the existing local CDP link.
// The passphrase is
// createKey(uid, dkey) with PRAGMA cipher_compatibility = 3 (SQLCipher 3):
//   - uid  : the active account id (directory lookup only for manual fallback).
//   - dkey : the active account's session key (or a manually supplied fallback).
// Without a session key the feature waits for login. dkey is used only to open the
// local file; it is never logged, returned over HTTP, or persisted here.
//
// searchIndex columns: msgId, content (FTS-tokenised text — lower-cased, stripped
// of punctuation, good for search not verbatim display), msgKey (conversation),
// msgType, ts (epoch ms, stored as text), fromUid ("0" = self).

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// --- key derivation (mirrors the app's createKey: char-wise minimum, length of
// the second argument). Pure, no secrets retained. ---
function createKey(a, b) {
  if (!a || !b) return "";
  a = String(a); b = String(b);
  const out = [];
  for (let i = 0; i < b.length; i++) {
    out.push(i < a.length ? String.fromCharCode(Math.min(b.charCodeAt(i), a.charCodeAt(i))) : b[i]);
  }
  return out.join("");
}

function zaloDataDir() {
  const appdata = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  return path.join(appdata, "ZaloData");
}

function productionDir() {
  return path.join(zaloDataDir(), "Database", "_production");
}

// The logged-in account id, from the single numeric _production/<uid> directory.
function currentUid() {
  let entries;
  try { entries = fs.readdirSync(productionDir(), { withFileTypes: true }); }
  catch { return null; }
  const uids = entries
    .filter(e => e.isDirectory() && /^\d+$/.test(e.name))
    .map(e => e.name);
  return uids.length === 1 ? uids[0] : null;
}

function ftsmPathFor(uid) {
  if (!/^\d+$/.test(String(uid))) return null;
  const direct = path.join(zaloDataDir(), `ftsm_${uid}.db`);
  if (fs.existsSync(direct)) return direct;
  return null;
}

// Locate the SQLCipher-enabled sqlite3 binding inside the patched runtime copy.
function bindingEntry() {
  const override = process.env.ZCAP_SQLCIPHER;
  if (override) return override;
  const exe = process.env.ZCAP_ZALO_EXE;
  if (!exe) return null;
  const fixed = path.join(path.dirname(exe), "resources", "app.asar.unpacked", "native", "nativelibs", "sqlite3", "index.js");
  if (fs.existsSync(fixed)) return fixed;
  // Future layouts may move the bundled SQLCipher binding; search the app copy.
  return findSqliteBinding(path.dirname(exe));
}

function findSqliteBinding(root) {
  const stack = [root];
  let visited = 0;
  while (stack.length && visited < 4000) {
    const directory = stack.pop();
    let entries;
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    visited++;
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name === 'index.js' && /sqlite3/i.test(path.basename(directory))) return full;
    }
  }
  return null;
}

// Lazily loaded, cached across calls. States: undefined (untried), object, or null (unavailable).
let sqliteModule;
function loadSqlite(logger) {
  if (sqliteModule !== undefined) return sqliteModule;
  const entry = bindingEntry();
  if (!entry || !fs.existsSync(entry)) {
    logger("history-cache: SQLCipher binding not found (set ZCAP_SQLCIPHER or ZCAP_ZALO_EXE)");
    sqliteModule = null;
    return null;
  }
  try {
    const mod = require(entry);
    if (!mod || !mod.Database) throw new Error("binding missing Database");
    sqliteModule = mod;
  } catch (e) {
    logger("history-cache: SQLCipher binding load failed: " + (e && e.message));
    sqliteModule = null;
  }
  return sqliteModule;
}

function sanitizeFtsQuery(q) {
  // FTS5 MATCH: keep word tokens, quote each as a prefix term. Drops operators
  // so user input can never form a malformed/injected MATCH expression.
  const tokens = String(q).toLocaleLowerCase("vi").match(/[\p{L}\p{N}]+/gu);
  if (!tokens || !tokens.length) return "";
  return tokens.slice(0, 12).map(t => `"${t}"*`).join(" ");
}

function normalizeRow(r) {
  return {
    msgId: r.msgId == null ? "" : String(r.msgId),
    content: typeof r.content === "string" ? r.content.slice(0, 4000) : "",
    msgKey: r.msgKey == null ? "" : String(r.msgKey),
    msgType: Number(r.msgType) || 0,
    ts: Number(r.ts) || 0,
    fromUid: r.fromUid == null ? "" : String(r.fromUid),
  };
}

async function snapshotHistory(source) {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'zcap-hist-'));
  const filename = path.join(directory, 'ftsm.db');
  const remove = () => fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
  try {
    await fs.promises.copyFile(source, filename);
    for (const suffix of ['-wal', '-shm']) {
      try { await fs.promises.copyFile(source + suffix, filename + suffix); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  } catch (error) {
    await remove();
    throw error;
  }
  return {filename, cleanup(db) {
    // Windows keeps the snapshot locked until SQLite closes its handles.
    if (!db) return remove();
    try { db.close(remove); }
    catch { return remove(); }
  }};
}

/**
 * Read message history from the local FTS database, read-only.
 * Resolves to { available, reason, items }. Never rejects.
 *   available=false means the feature is off (no dkey / no binding / no db);
 *   `reason` is a short machine-ish tag for the UI, never a secret.
 */
export async function readZaloMessageHistory(logger = () => {}, opts = {}) {
  const { limit = 200, query = "", msgKey = "", sinceTs = 0, msgId = "" } = opts;
  const off = reason => ({ available: false, reason, items: [] });

  const hasActiveSession = Object.hasOwn(opts, 'session');
  const dkey = hasActiveSession ? opts.session?.dkey : process.env.ZCAP_ZALO_DKEY;
  if (!dkey) return off("no-dkey");

  const uid = hasActiveSession ? opts.session?.uid : currentUid();
  if (!uid) return off("no-account");

  const src = ftsmPathFor(uid);
  if (!src || !fs.existsSync(src)) return off("no-db");

  const sqlite = loadSqlite(logger);
  if (!sqlite) return off("no-binding");

  const passphrase = createKey(uid, dkey);
  if (!passphrase) return off("no-key");

  const cap = Math.max(1, Math.min(Number(limit) || 200, 5000));
  const ftsMatch = sanitizeFtsQuery(query);
  const since = Number(sinceTs) || 0;

  let snapshot;
  try { snapshot = await snapshotHistory(src); }
  catch (error) { logger('history-cache: snapshot failed: ' + error.code); return off('tmp-failed'); }
  const {filename:tmp,cleanup} = snapshot;

  return await new Promise(resolve => {
    let settled = false;
    const finish = value => { if (!settled) { settled = true; resolve(value); } };
    let db;
    try {
      db = new sqlite.Database(tmp, sqlite.OPEN_READONLY, err => {
        if (err) { logger("history-cache: open failed: " + err.message); cleanup(db); return finish(off("open-failed")); }
        db.serialize(() => {
          const runQuery = (compat) => {
            db.run(`PRAGMA key='${passphrase.replace(/'/g, "''")}'`);
            db.run(`PRAGMA cipher_compatibility = ${compat}`);

            const where = [];
            const params = [];
            if (msgId) { where.push("msgId = ?"); params.push(String(msgId)); }
            if (ftsMatch) { where.push("searchIndex MATCH ?"); params.push(ftsMatch); }
            if (msgKey) { where.push("msgKey = ?"); params.push(String(msgKey)); }
            if (since > 0) { where.push("CAST(ts AS INTEGER) >= ?"); params.push(since); }
            const clause = where.length ? " WHERE " + where.join(" AND ") : "";
            // Zalo's FTS index can hold several identical rows per message (same
            // msgId); collapse them. Rows with no msgId keep their own rowid so
            // distinct messages are never merged.
            const sql = `SELECT msgId, content, msgKey, msgType, ts, fromUid FROM searchIndex${clause} GROUP BY CASE WHEN msgId IS NULL OR msgId='' THEN 'r'||rowid ELSE msgId END ORDER BY CAST(ts AS INTEGER) DESC LIMIT ?`;
            params.push(cap);

            db.all(sql, params, (qerr, rows) => {
              if (qerr) {
                // Future SQLCipher versions may need compatibility 4 instead of 3.
                if (compat === 3) { logger("history-cache: retrying with cipher_compatibility=4"); return runQuery(4); }
                logger("history-cache: query failed: " + qerr.message); cleanup(db); return finish(off("query-failed"));
              }
              const items = (rows || []).map(normalizeRow);
              cleanup(db);
              finish({ available: true, reason: "ok", items });
            });
          };
          runQuery(3);
        });
      });
    } catch (e) {
      logger("history-cache: unexpected: " + (e && e.message));
      cleanup(db);
      finish(off("error"));
    }
  });
}

// Total indexed message count (cheap availability probe for the UI). Resolves to
// a number, or null when the feature is off.
export async function countZaloMessageHistory(logger = () => {}) {
  const dkey = process.env.ZCAP_ZALO_DKEY;
  if (!dkey) return null;
  const uid = currentUid();
  if (!uid) return null;
  const src = ftsmPathFor(uid);
  if (!src || !fs.existsSync(src)) return null;
  const sqlite = loadSqlite(logger);
  if (!sqlite) return null;
  const passphrase = createKey(uid, dkey);
  if (!passphrase) return null;

  let snapshot;
  try { snapshot = await snapshotHistory(src); } catch { return null; }
  const {filename:tmp,cleanup} = snapshot;
  return await new Promise(resolve => {
    let db;
    try {
      db = new sqlite.Database(tmp, sqlite.OPEN_READONLY, err => {
        if (err) { cleanup(db); return resolve(null); }
        db.serialize(() => {
          const runCount = (compat) => {
            db.run(`PRAGMA key='${passphrase.replace(/'/g, "''")}'`);
            db.run(`PRAGMA cipher_compatibility = ${compat}`);
            db.all("SELECT count(DISTINCT msgId) AS c FROM searchIndex", (qerr, rows) => {
              if (qerr && compat === 3) return runCount(4);
              const c = !qerr && rows && rows[0] ? Number(rows[0].c) || 0 : null;
              cleanup(db);
              resolve(c);
            });
          };
          runCount(3);
        });
      });
    } catch { cleanup(db); resolve(null); }
  });
}

// Exposed for tests.
export const __test = { createKey, sanitizeFtsQuery, normalizeRow, snapshotHistory };
