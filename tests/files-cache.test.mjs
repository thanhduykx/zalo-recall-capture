// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readZaloSharedFiles } from "../files-cache.mjs";

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zcap-files-fixture-"));
  const dbPath = path.join(dir, "Storage.db");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE 'db-stchecksum' (checksum TEXT, url TEXT, size INTEGER, isGroup INTEGER, ts INTEGER, zname TEXT)");
  const ins = db.prepare("INSERT INTO 'db-stchecksum' (checksum,url,size,isGroup,ts,zname) VALUES (?,?,?,?,?,?)");
  ins.run("a", "https://file-stal-1.dlfl.vn/gr/aaa", 2048, 1, 2000, "Report.pdf");
  ins.run("b", "https://file-stal-2.dlfl.vn/no/bbb", 500, 0, 3000, "Photo.zip");
  ins.run("c", "ftp://bad/url", 10, 0, 1000, "WeirdUrl.bin");          // non-http url -> blanked
  db.close();
  return { dir, dbPath };
}

test("shared files are returned newest-first with parsed fields", () => {
  const { dir, dbPath } = makeFixture();
  try {
    const files = readZaloSharedFiles(() => {}, 100, dbPath);
    assert.equal(files.length, 3);
    assert.equal(files[0].name, "Photo.zip", "ts 3000 first");
    assert.equal(files[0].isGroup, false);
    assert.equal(files[1].name, "Report.pdf");
    assert.equal(files[1].isGroup, true);
    assert.equal(files[1].size, 2048);
    const weird = files.find(f => f.name === "WeirdUrl.bin");
    assert.equal(weird.url, "", "non-http url blanked");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("limit is honoured", () => {
  const { dir, dbPath } = makeFixture();
  try {
    assert.equal(readZaloSharedFiles(() => {}, 1, dbPath).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("missing database returns empty array", () => {
  const files = readZaloSharedFiles(() => {}, 100, path.join(os.tmpdir(), "nope-" + Date.now(), "Storage.db"));
  assert.deepEqual(files, []);
});
