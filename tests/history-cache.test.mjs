// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readZaloMessageHistory, countZaloMessageHistory, __test } from "../history-cache.mjs";

const { createKey, sanitizeFtsQuery, normalizeRow } = __test;

test("createKey mirrors the app: char-wise minimum, length of the second argument", () => {
  // Same length: min of each char code.
  assert.equal(createKey("ab", "xy"), "ab");            // min(a,x)=a, min(b,y)=b
  assert.equal(createKey("xy", "ab"), "ab");            // symmetric on value, length follows 2nd arg
  // Second argument longer: extra chars taken verbatim from the 2nd argument.
  assert.equal(createKey("1", "999"), "199");           // min(1,9)=1, then '9','9'
  // First argument longer: result length still equals the 2nd argument's length.
  assert.equal(createKey("abcd", "aa").length, 2);
  // Empty inputs yield empty key (feature stays off rather than opening with "").
  assert.equal(createKey("", "abc"), "");
  assert.equal(createKey("abc", ""), "");
});

test("sanitizeFtsQuery keeps word tokens and never emits MATCH operators", () => {
  assert.equal(sanitizeFtsQuery("hello world"), '"hello"* "world"*');
  // Vietnamese letters/diacritics are word characters.
  assert.equal(sanitizeFtsQuery("Họp nhóm"), '"họp"* "nhóm"*');
  // FTS5 operators / punctuation are stripped — cannot inject an expression.
  assert.equal(sanitizeFtsQuery('a OR b AND "c" NEAR(d)'), '"a"* "or"* "b"* "and"* "c"* "near"* "d"*');
  assert.equal(sanitizeFtsQuery('" OR searchIndex MATCH x --'), '"or"* "searchindex"* "match"* "x"*');
  // Empty / punctuation-only input yields no match clause.
  assert.equal(sanitizeFtsQuery(""), "");
  assert.equal(sanitizeFtsQuery("   -- "), "");
});

test("normalizeRow coerces types and caps content length", () => {
  const row = normalizeRow({ msgId: 123, content: "x".repeat(5000), msgKey: 456, msgType: "6", ts: "1781532427014", fromUid: 0 });
  assert.equal(row.msgId, "123");
  assert.equal(row.content.length, 4000);
  assert.equal(row.msgKey, "456");
  assert.equal(row.msgType, 6);
  assert.equal(row.ts, 1781532427014);
  assert.equal(row.fromUid, "0");
  // Missing/odd fields degrade to safe defaults.
  const bare = normalizeRow({});
  assert.deepEqual(bare, { msgId: "", content: "", msgKey: "", msgType: 0, ts: 0, fromUid: "" });
});

test("standalone reader waits when neither an active session nor a manual key is supplied", async () => {
  const prev = process.env.ZCAP_ZALO_DKEY;
  delete process.env.ZCAP_ZALO_DKEY;
  try {
    const result = await readZaloMessageHistory(() => {}, { limit: 10 });
    assert.equal(result.available, false);
    assert.equal(result.reason, "no-dkey");
    assert.deepEqual(result.items, []);
    assert.equal(await countZaloMessageHistory(() => {}), null);
  } finally {
    if (prev === undefined) delete process.env.ZCAP_ZALO_DKEY;
    else process.env.ZCAP_ZALO_DKEY = prev;
  }
});

test('active account never falls back to another account database on disk', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zcap-history-account-'));
  const previous = process.env.APPDATA;
  try {
    process.env.APPDATA = directory;
    const root = path.join(directory, 'ZaloData');
    await fs.mkdir(path.join(root, 'Database', '_production', '999'), { recursive: true });
    await fs.writeFile(path.join(root, 'ftsm_999.db'), 'other-account-fixture');
    const response = await readZaloMessageHistory(() => {}, { session: { uid: '123', dkey: 'synthetic-key' } });
    assert.equal(response.reason, 'no-db');
    assert.deepEqual(response.items, []);
  } finally {
    if (previous === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('history snapshots copy the database and optional WAL, preserve the source and clean up', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zcap-history-source-'));
  const source = path.join(directory, 'ftsm.db');
  let snapshot;
  try {
    await fs.writeFile(source, 'database fixture');
    await fs.writeFile(source + '-wal', 'WAL fixture');
    snapshot = await __test.snapshotHistory(source);
    assert.equal(await fs.readFile(snapshot.filename, 'utf8'), 'database fixture');
    assert.equal(await fs.readFile(snapshot.filename + '-wal', 'utf8'), 'WAL fixture');
    await assert.rejects(fs.stat(snapshot.filename + '-shm'), {code:'ENOENT'});
    await snapshot.cleanup();
    await assert.rejects(fs.stat(snapshot.filename), {code:'ENOENT'});
    assert.equal(await fs.readFile(source, 'utf8'), 'database fixture');
    await assert.rejects(__test.snapshotHistory(path.join(directory, 'missing.db')), {code:'ENOENT'});
  } finally {
    await snapshot?.cleanup();
    await fs.rm(directory, {recursive:true,force:true});
  }
});
