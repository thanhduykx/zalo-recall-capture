// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readZaloNameCache, readZaloProfileCache, nameCacheAvailable } from "../name-cache.mjs";

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zcap-name-fixture-"));
  const dbPath = path.join(dir, "Storage.db");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE 'info-cache' (key TEXT PRIMARY KEY, val TEXT)");
  const ins = db.prepare("INSERT INTO 'info-cache' (key, val) VALUES (?, ?)");
  ins.run("0_6417013648693594758", JSON.stringify({ zName: "Blaze", avatar: "https://ava.zadn.vn/a.jpg" }));
  ins.run("0_4298046053176262702", JSON.stringify({ zName: "Anh Tài" }));
  ins.run("0_111222333444", JSON.stringify({ dName: "Fallback Name" })); // dName fallback
  ins.run("0_999888777666", JSON.stringify({ zName: "   " }));            // blank -> skipped
  ins.run("0_555", JSON.stringify({ zName: "TooShortUid" }));             // uid < 6 digits -> skipped
  ins.run("0_123456789012", "{bad json");                                 // unparseable -> skipped
  ins.run("1_6417013648693594758", JSON.stringify({ zName: "WrongPrefix" })); // not 0_ -> skipped
  db.close();
  return { dir, dbPath };
}

test("name cache resolves zName and dName for 0_<uid> rows", () => {
  const { dir, dbPath } = makeFixture();
  try {
    const got = new Map();
    const n = readZaloNameCache((uid, name) => got.set(uid, name), () => {}, dbPath);
    assert.equal(n, 3, "should learn exactly the three valid rows");
    assert.equal(got.get("6417013648693594758"), "Blaze");
    assert.equal(got.get("4298046053176262702"), "Anh Tài");
    assert.equal(got.get("111222333444"), "Fallback Name");
    assert.ok(!got.has("999888777666"), "blank name skipped");
    assert.ok(!got.has("555"), "short uid skipped");
    assert.ok(!got.has("123456789012"), "bad json skipped");
    assert.ok(!got.has("6417013648693594758") || got.get("6417013648693594758") !== "WrongPrefix", "wrong-prefix row not used");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("profile cache returns avatar url when present, https-only", () => {
  const { dir, dbPath } = makeFixture();
  try {
    const got = new Map();
    readZaloProfileCache((uid, p) => got.set(uid, p), () => {}, dbPath);
    assert.equal(got.get("6417013648693594758").name, "Blaze");
    assert.equal(got.get("6417013648693594758").avatar, "https://ava.zadn.vn/a.jpg");
    assert.equal(got.get("4298046053176262702").avatar, undefined, "no avatar field -> undefined");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("missing database returns zero and does not throw", () => {
  const got = new Map();
  const n = readZaloNameCache((u, nm) => got.set(u, nm), () => {}, path.join(os.tmpdir(), "zcap-nonexistent-" + Date.now(), "Storage.db"));
  assert.equal(n, 0);
  assert.equal(got.size, 0);
});

test("node:sqlite is available in this runtime", () => {
  assert.equal(nameCacheAvailable(), true);
});
