// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Read-only resolver of uid -> display name from Zalo PC's own local cache.
//
// Zalo stores a plaintext profile/contact cache in Storage.db (table
// "info-cache"), keyed "0_<uid>" with a JSON value that carries the display
// name as "zName". Reading it is a LOCAL FILE read only: no network request,
// no Zalo API call, nothing that touches the account — so it cannot trigger
// anti-abuse flagging. It resolves names for every contact/member the client
// has already cached (i.e. anyone whose profile the user has ever loaded),
// which is most people in the user's conversations.
//
// The other per-account DBs (MsgInfo/Meta/Sync) are SQLCipher-encrypted and are
// deliberately NOT touched here.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

let DatabaseSync = null;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* older node: feature simply stays off */ }

export function nameCacheAvailable() { return !!DatabaseSync; }

function storageDbPath() {
  const appdata = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  return path.join(appdata, "ZaloData", "Database", "_production", "Storage.db");
}

function pickName(o) {
  const n = o.zName || o.dName || o.displayName || o.name;
  if (typeof n !== "string") return null;
  const t = n.trim();
  if (!t || /^\d+$/.test(t) || t === "undefined") return null;
  return t.slice(0, 256);
}

function pickAvatar(o) {
  const a = o.avatar || o.avatarUrl || o.avt;
  if (typeof a !== "string") return null;
  const t = a.trim();
  if (!/^https?:\/\//i.test(t)) return null;
  return t.slice(0, 1024);
}

// Reads the local profile cache and invokes onProfile(uid, { name, avatar })
// for each row that yields at least a name. Returns the number learned. Never
// throws: on any error it logs and returns 0, so the capture agent is never
// destabilised by it.
export function readZaloProfileCache(onProfile, logger = () => {}, dbPath = storageDbPath()) {
  if (!DatabaseSync) { logger("name-cache: node:sqlite unavailable"); return 0; }

  const src = dbPath;
  if (!fs.existsSync(src)) { logger("name-cache: Storage.db not found at " + src); return 0; }

  // Copy the file (plus any WAL/SHM sidecars) before opening, so a lock held by
  // the running Zalo process can never block or corrupt the read.
  let tmpDir;
  try { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zcap-names-")); }
  catch (e) { logger("name-cache: tmp dir failed: " + (e && e.message)); return 0; }
  const tmp = path.join(tmpDir, "Storage.db");

  let db = null, count = 0;
  try {
    for (const suffix of ["", "-wal", "-shm"]) {
      try { if (fs.existsSync(src + suffix)) fs.copyFileSync(src + suffix, tmp + suffix); } catch { /* sidecar may vanish between stat and copy */ }
    }
    db = new DatabaseSync(tmp, { readOnly: true });
    const rows = db.prepare("SELECT key, val FROM 'info-cache' WHERE key LIKE '0\\_%' ESCAPE '\\'").all();
    for (const r of rows) {
      const uid = String(r.key || "").slice(2);
      if (!/^\d{6,}$/.test(uid)) continue;
      let o;
      try { o = JSON.parse(r.val); } catch { continue; }
      if (!o || typeof o !== "object") continue;
      const name = pickName(o);
      if (!name) continue;
      try { onProfile(uid, { name, avatar: pickAvatar(o) || undefined }); count++; } catch { /* must not break the loop */ }
    }
  } catch (e) {
    logger("name-cache: read failed: " + (e && e.message));
  } finally {
    try { db && db.close(); } catch { /* already closed */ }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
  return count;
}

// Back-compat convenience: name-only view over the profile cache.
export function readZaloNameCache(onName, logger = () => {}, dbPath = storageDbPath()) {
  return readZaloProfileCache((uid, p) => onName(uid, p.name), logger, dbPath);
}
