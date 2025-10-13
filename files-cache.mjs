// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Read-only index of files shared through Zalo, from the client's own local
// transfer cache (Storage.db, table "db-stchecksum"). Like name-cache.mjs this
// is a LOCAL FILE read only — no network, no Zalo API call, no account risk.
//
// Columns: checksum, url (direct download link), size (bytes), isGroup (0/1),
// ts (ms), zname (file name). The URLs are Zalo CDN links and may require the
// user's session / expire; they are surfaced as-is, not fetched here.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

let DatabaseSync = null;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* older node: feature stays off */ }

function storageDbPath() {
  const appdata = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  return path.join(appdata, "ZaloData", "Database", "_production", "Storage.db");
}

// Returns an array of { name, url, size, isGroup, ts }, newest first, capped at
// `limit`. Never throws: returns [] on any error.
export function readZaloSharedFiles(logger = () => {}, limit = 2000, dbPath = storageDbPath()) {
  if (!DatabaseSync) { logger("files-cache: node:sqlite unavailable"); return []; }
  const src = dbPath;
  if (!fs.existsSync(src)) { logger("files-cache: Storage.db not found"); return []; }

  let tmpDir;
  try { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zcap-files-")); }
  catch (e) { logger("files-cache: tmp dir failed: " + (e && e.message)); return []; }
  const tmp = path.join(tmpDir, "Storage.db");

  let db = null;
  const out = [];
  try {
    for (const suffix of ["", "-wal", "-shm"]) {
      try { if (fs.existsSync(src + suffix)) fs.copyFileSync(src + suffix, tmp + suffix); } catch { /* sidecar may vanish */ }
    }
    db = new DatabaseSync(tmp, { readOnly: true });
    const cap = Math.max(1, Math.min(Number(limit) || 2000, 10000));
    const rows = db.prepare(
      "SELECT zname, url, size, isGroup, ts FROM 'db-stchecksum' ORDER BY ts DESC LIMIT ?"
    ).all(cap);
    for (const r of rows) {
      const name = typeof r.zname === "string" ? r.zname.trim().slice(0, 512) : "";
      const url = typeof r.url === "string" ? r.url.trim() : "";
      if (!name && !url) continue;
      out.push({
        name: name || "(unnamed)",
        url: /^https?:\/\//i.test(url) ? url.slice(0, 2048) : "",
        size: Number(r.size) || 0,
        isGroup: r.isGroup === 1 || r.isGroup === "1",
        ts: Number(r.ts) || 0,
      });
    }
  } catch (e) {
    logger("files-cache: read failed: " + (e && e.message));
  } finally {
    try { db && db.close(); } catch { /* already closed */ }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
  return out;
}
