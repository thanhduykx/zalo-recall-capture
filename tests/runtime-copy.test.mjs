// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { allowPipeInAsar, readAsar, readIntegrityFuse, disableIntegrityInCopy, prepareRuntimeCopy, sha256 } from '../runtime-copy.mjs';

const guard = `const DISALLOWED_DEBUG_SWITCHES = ['remote-debugging-port', 'remote-debugging-pipe', 'inspect'];
function enforceDebugPolicy(app) { return DISALLOWED_DEBUG_SWITCHES.some(name => app.commandLine.hasSwitch(name)); }
module.exports = {enforceDebugPolicy};`;

function archive(source = guard, pretty = false) {
  const bytes = Buffer.from(source);
  const blockSize = 64;
  const blocks = [];
  for (let start = 0; start < bytes.length; start += blockSize) blocks.push(sha256(bytes.subarray(start, start + blockSize)));
  const header = { files: {
    'debug-guard.js': { size: bytes.length, offset: '0', integrity: { algorithm: 'SHA256', hash: sha256(bytes), blockSize, blocks } },
    'unchanged.txt': { size: 4, offset: String(bytes.length) },
  } };
  const json = Buffer.from(JSON.stringify(header, null, pretty ? 2 : undefined));
  const padding = (4 - json.length % 4) % 4;
  const headerSize = 8 + json.length + padding;
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0); prefix.writeUInt32LE(headerSize, 4);
  prefix.writeUInt32LE(headerSize - 4, 8); prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json, Buffer.alloc(padding), bytes, Buffer.from('KEEP')]);
}

function nativeRuntime() {
  const bytes = Buffer.alloc(1024);
  bytes.write('MZ'); bytes.writeUInt32LE(128, 60); bytes.write('PE\0\0', 128);
  bytes.write('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 512);
  bytes[544] = 1; bytes[545] = 8;
  bytes.write('01011101', 546);
  return bytes;
}

function blocksPipe(source, flag) {
  const context = { module: { exports: {} } };
  vm.runInNewContext(source, context);
  return context.module.exports.enforceDebugPolicy({ commandLine: { hasSwitch: name => name === flag } });
}

test('ASAR edit allows pipe only, preserves offsets and rebuilds guard integrity', () => {
  const original = archive();
  const edited = allowPipeInAsar(original);
  const parsed = readAsar(edited.bytes);
  assert.equal(edited.bytes.length, original.length);
  assert.equal(blocksPipe(guard, 'remote-debugging-pipe'), true);
  assert.equal(blocksPipe(parsed.source, 'remote-debugging-pipe'), false);
  for (const flag of ['remote-debugging-port', 'inspect']) assert.equal(blocksPipe(parsed.source, flag), true);
  assert.equal(edited.bytes.subarray(-4).toString(), 'KEEP');
  assert.equal(parsed.entry.integrity.hash, sha256(Buffer.from(parsed.source)));
  const bytes = Buffer.from(parsed.source);
  assert.deepEqual(parsed.entry.integrity.blocks, Array.from({ length: Math.ceil(bytes.length / 64) }, (_, index) => sha256(bytes.subarray(index * 64, (index + 1) * 64))));
  assert.equal(readAsar(original).source, guard);
});

test('unknown/truncated/ambiguous layouts fail without producing a guessed patch', () => {
  assert.throws(() => allowPipeInAsar(Buffer.alloc(8)), /prefix/);
  assert.throws(() => allowPipeInAsar(archive(guard.replace('remote-debugging-pipe', 'unknown-switch'))), /exactly one/);
  assert.throws(() => allowPipeInAsar(archive(guard.replace("'inspect'", "'remote-debugging-pipe'"))), /exactly one/);
  assert.throws(() => allowPipeInAsar(archive(guard, true)), /serialization/);
});

test('native edit changes only the integrity fuse, preserving every other byte', () => {
  const original = nativeRuntime();
  const edited = disableIntegrityInCopy(original);
  assert.equal(readIntegrityFuse(original).enabled, true);
  assert.equal(readIntegrityFuse(edited.bytes).enabled, false);
  assert.equal(edited.changed, true);
  assert.deepEqual([...original.keys()].filter(index => original[index] !== edited.bytes[index]), [550]);
  assert.equal(disableIntegrityInCopy(edited.bytes).changed, false);
  assert.throws(() => readIntegrityFuse(Buffer.concat([original, original])), /found 2/);
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zcap-copy-test-'));
  t.after(async () => {
    if (!root.startsWith(path.join(os.tmpdir(), 'zcap-copy-test-'))) throw new Error('Unexpected fixture directory');
    await fs.rm(root, { recursive: true, force: true });
  });
  const source = path.join(root, 'source');
  await fs.mkdir(path.join(source, 'resources'), { recursive: true });
  await fs.writeFile(path.join(source, 'resources/app.asar'), archive());
  await fs.writeFile(path.join(source, 'Zalo.exe'), nativeRuntime());
  return { root, source };
}

test('copy creation leaves source untouched, records hashes and refuses overwrites', async t => {
  const { root, source } = await fixture(t);
  const destination = path.join(root, 'copy');
  await fs.writeFile(path.join(source, 'auxiliary.txt'), 'program fixture');
  await fs.writeFile(path.join(source, 'resources', 'additional.txt'), 'nested fixture');
  const manifest = await prepareRuntimeCopy(source, destination);
  assert.equal(manifest.complete, true);
  assert.equal(manifest.originalInstallationModified, false);
  assert.equal(manifest.nativeIntegrityFuseChanged, true);
  assert.deepEqual(await fs.readFile(path.join(source, 'Zalo.exe')), nativeRuntime());
  assert.deepEqual(await fs.readFile(path.join(source, 'resources/app.asar')), archive());
  assert.equal(sha256(await fs.readFile(path.join(destination, 'Zalo.exe'))), manifest.copiedExeSha256);
  assert.equal(await fs.readFile(path.join(destination, 'auxiliary.txt'), 'utf8'), 'program fixture');
  assert.equal(await fs.readFile(path.join(destination, 'resources', 'additional.txt'), 'utf8'), 'nested fixture');
  await assert.rejects(prepareRuntimeCopy(source, destination), /EEXIST/);
  await assert.rejects(prepareRuntimeCopy(source, path.join(source, 'nested')), /separate directories/);
});

test('profile data and inspection-only mode do not create a runtime copy', async t => {
  const { root, source } = await fixture(t);
  const destination = path.join(root, 'copy');
  const script = fileURLToPath(new URL('../prepare-runtime-copy.mjs', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [script, '--source', source, '--destination', destination]);
  assert.equal(JSON.parse(stdout).inspectionOnly, true);
  await assert.rejects(fs.access(destination));
  await fs.mkdir(path.join(source, 'ZaloData'));
  await assert.rejects(prepareRuntimeCopy(source, destination), /profile data/);
  await assert.rejects(fs.access(destination));
});

test('a failed copy retains an incomplete marker instead of claiming readiness', async t => {
  const { root, source } = await fixture(t);
  await fs.writeFile(path.join(source, 'zcap-runtime-copy.json'), 'reserved-name-conflict');
  const destination = path.join(root, 'incomplete-copy');
  await assert.rejects(prepareRuntimeCopy(source, destination), /EEXIST/);
  const marker = JSON.parse(await fs.readFile(path.join(destination, 'zcap-runtime-copy.json'), 'utf8'));
  assert.equal(marker.complete, false);
  assert.equal(await fs.readFile(path.join(source, 'zcap-runtime-copy.json'), 'utf8'), 'reserved-name-conflict');
});

function archiveNamed(source, filename) {
  const bytes = Buffer.from(source);
  const header = { files: { [filename]: { size: bytes.length, offset: '0' }, 'other.txt': { size: 4, offset: String(bytes.length) } } };
  const json = Buffer.from(JSON.stringify(header));
  const headerSize = 8 + json.length;
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0); prefix.writeUInt32LE(headerSize, 4);
  prefix.writeUInt32LE(headerSize - 4, 8); prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json, bytes, Buffer.from('KEEP')]);
}

test('future guard shapes and renamed guard files still patch the pipe restriction', () => {
  const futureGuard = "const BLOCKED = ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'js-flags'];\nfunction enforceDebugPolicy(app){ return BLOCKED.some(n => app.commandLine.hasSwitch(n)); }\nmodule.exports = {enforceDebugPolicy};";
  const edited = allowPipeInAsar(archive(futureGuard));
  assert.equal(blocksPipe(futureGuard, 'remote-debugging-pipe'), true);
  const parsed = readAsar(edited.bytes);
  assert.equal(blocksPipe(parsed.source, 'remote-debugging-pipe'), false);
  for (const flag of ['remote-debugging-port', 'inspect', 'js-flags']) assert.equal(blocksPipe(parsed.source, flag), true);

  const relocated = archiveNamed(guard, 'main/zz-guard.js');
  const patched = allowPipeInAsar(relocated);
  const reparsed = readAsar(patched.bytes);
  assert.equal(blocksPipe(reparsed.source, 'remote-debugging-pipe'), false);
  assert.equal(blocksPipe(reparsed.source, 'remote-debugging-port'), true);
  assert.equal(patched.bytes.length, relocated.length);
});
