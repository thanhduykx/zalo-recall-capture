// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function readAsar(archive) {
  if (archive.length < 16 || archive.readUInt32LE(0) !== 4) throw new Error('Invalid ASAR prefix');
  const headerSize = archive.readUInt32LE(4);
  const jsonSize = archive.readUInt32LE(12);
  const dataOffset = 8 + headerSize;
  if (jsonSize < 2 || jsonSize > headerSize - 8 || dataOffset > archive.length) throw new Error('Invalid ASAR header bounds');
  const header = JSON.parse(archive.subarray(16, 16 + jsonSize).toString('utf8'));
  const entry = header.files?.['debug-guard.js'];
  if (entry && !entry.unpacked && /^\d+$/.test(String(entry.offset))) {
    const offset = dataOffset + Number(entry.offset);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(entry.size) || entry.size < 1 || offset + entry.size > archive.length) {
      throw new Error('Invalid debug guard bounds');
    }
    return { header, jsonSize, entry, offset, source: archive.subarray(offset, offset + entry.size).toString('utf8') };
  }
  // Future Zalo builds may rename or relocate the guard file. Scan packed files
  // (smallest first, bounded) for one that still carries the debug guard.
  const candidates = [];
  const walk = (node, prefix) => {
    for (const [name, value] of Object.entries(node.files || {})) {
      const full = prefix ? `${prefix}/${name}` : name;
      if (value.files) walk(value, full);
      else if (!value.unpacked && /^\d+$/.test(String(value.offset)) && value.size >= 1 && value.size <= 4 * 1024 * 1024) candidates.push({ full, value });
    }
  };
  walk(header, '');
  candidates.sort((a, b) => a.value.size - b.value.size);
  let scanned = 0;
  for (const candidate of candidates) {
    if (scanned > 64 * 1024 * 1024) break;
    const offset = dataOffset + Number(candidate.value.offset);
    if (!Number.isSafeInteger(offset) || offset + candidate.value.size > archive.length) continue;
    const source = archive.subarray(offset, offset + candidate.value.size).toString('utf8');
    scanned += candidate.value.size;
    if (source.includes("'remote-debugging-pipe'") || source.includes('enforceDebugPolicy')) {
      return { header, jsonSize, entry: candidate.value, offset, source, guardFile: candidate.full };
    }
  }
  throw new Error('Packed debug-guard.js is missing');
}

export function allowPipeInAsar(archive) {
  const parsed = readAsar(archive);
  const { header, jsonSize, entry, offset, source } = parsed;
  // Future guard shapes may rename the array/function; any guard with exactly
  // one quoted pipe restriction can be patched the same way.
  const matches = [...source.matchAll(/(['"])remote-debugging-pipe\1/g)];
  if (matches.length !== 1) throw new Error(`Expected exactly one pipe restriction, found ${matches.length}`);
  const match = matches[0];
  const replacement = match[0].replace(/[^\r\n]/g, ' ');
  const patchedSource = source.slice(0, match.index) + replacement + source.slice(match.index + match[0].length);
  const guard = Buffer.from(patchedSource, 'utf8');
  if (guard.length !== entry.size) throw new Error('Guard byte length changed');
  if (entry.integrity) {
    const integrity = entry.integrity;
    if (integrity.algorithm !== 'SHA256' || !Number.isInteger(integrity.blockSize) || integrity.blockSize < 1 || integrity.blockSize > 16 * 1024 * 1024) {
      throw new Error('Unsupported ASAR integrity format');
    }
    integrity.hash = sha256(guard);
    integrity.blocks = [];
    for (let start = 0; start < guard.length; start += integrity.blockSize) integrity.blocks.push(sha256(guard.subarray(start, start + integrity.blockSize)));
  }
  const encodedHeader = Buffer.from(JSON.stringify(header), 'utf8');
  if (encodedHeader.length !== jsonSize) throw new Error('Header serialization changed byte length; refusing unsafe rewrite');
  const patched = Buffer.from(archive);
  encodedHeader.copy(patched, 16);
  guard.copy(patched, offset);
  return { bytes: patched, originalGuardHash: sha256(Buffer.from(source, 'utf8')), patchedGuardHash: sha256(guard) };
}

export function readIntegrityFuse(executable) {
  const positions = [];
  let cursor = 0;
  while ((cursor = executable.indexOf(FUSE_SENTINEL, cursor)) !== -1) {
    const wire = cursor + FUSE_SENTINEL.length;
    if (executable[wire] === 1 && executable[wire + 1] >= 5 && wire + 2 + executable[wire + 1] <= executable.length) {
      const position = wire + 2 + 4;
      if ([0x30, 0x31].includes(executable[position])) positions.push(position);
    }
    cursor++;
  }
  if (positions.length !== 1) throw new Error(`Expected one Windows integrity fuse, found ${positions.length}`);
  return { position: positions[0], enabled: executable[positions[0]] === 0x31 };
}

export function disableIntegrityInCopy(executable) {
  const fuse = readIntegrityFuse(executable);
  const bytes = Buffer.from(executable);
  bytes[fuse.position] = 0x30;
  return { bytes, changed: fuse.enabled, position: fuse.position };
}

export async function inspectRuntime(sourceDirectory) {
  const source = await fs.realpath(sourceDirectory);
  for (const name of ['Zalo.exe', 'resources/app.asar']) {
    const stat = await fs.lstat(path.join(source, name));
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Expected regular program file: ${name}`);
  }
  const [archive, executable] = await Promise.all([
    fs.readFile(path.join(source, 'resources/app.asar')),
    fs.readFile(path.join(source, 'Zalo.exe')),
  ]);
  const peOffset = executable.length >= 64 ? executable.readUInt32LE(0x3c) : -1;
  if (executable.subarray(0, 2).toString() !== 'MZ' || peOffset < 64 || peOffset + 6 > executable.length ||
      executable.subarray(peOffset, peOffset + 4).toString() !== 'PE\0\0') throw new Error('Source is not a Windows PE runtime');
  const archivePatch = allowPipeInAsar(archive);
  const executablePatch = disableIntegrityInCopy(executable);
  return { source, archive, executable, archivePatch, executablePatch };
}

async function programSize(directory) {
  let total = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    const stat = await fs.lstat(filename);
    if (stat.isSymbolicLink()) throw new Error('Program contains a link; refusing to follow it');
    if (stat.isDirectory()) {
      if (/^(?:ZaloData|User Data|web-profile)$/i.test(entry.name)) throw new Error('Source contains user profile data');
      total += await programSize(filename);
    } else if (stat.isFile()) total += stat.size;
    else throw new Error('Unsupported program file type');
  }
  return total;
}

export async function prepareRuntimeCopy(sourceDirectory, destinationDirectory) {
  const inspected = await inspectRuntime(sourceDirectory);
  const destination = path.resolve(destinationDirectory);
  const parent = await fs.realpath(path.dirname(destination));
  const resolvedDestination = path.join(parent, path.basename(destination));
  const sourceKey = inspected.source.toLowerCase() + path.sep;
  const destinationKey = resolvedDestination.toLowerCase() + path.sep;
  if (destinationKey.startsWith(sourceKey) || sourceKey.startsWith(destinationKey)) throw new Error('Source and destination must be separate directories');
  const [size, disk] = await Promise.all([programSize(inspected.source), fs.statfs(parent)]);
  if (disk.bavail * disk.bsize < size + 128 * 1024 * 1024) throw new Error('Insufficient free disk space for a complete program copy');
  await fs.mkdir(resolvedDestination); // Must be new; never merge into an existing installation.
  const manifestPath = path.join(resolvedDestination, 'zcap-runtime-copy.json');
  await fs.writeFile(manifestPath, JSON.stringify({ format: 1, complete: false, sourceDirectory: inspected.source }));
  const copyOptions = {
    recursive: true, force: false, errorOnExist: true,
    filter: async filename => {
      const stat = await fs.lstat(filename);
      if (stat.isSymbolicLink()) throw new Error('Program copy contains a link; refusing to follow it');
      if (stat.isDirectory() && /^(?:ZaloData|User Data|web-profile)$/i.test(path.basename(filename))) throw new Error('Source contains user profile data');
      return true;
    },
  };
  // The destination is exclusively reserved above for the incomplete marker.
  // Copy its children into new paths: newer Node versions reject fs.cp onto
  // an existing root when errorOnExist is enabled, even for a directory.
  for (const name of await fs.readdir(inspected.source)) {
    await fs.cp(path.join(inspected.source, name), path.join(resolvedDestination, name), copyOptions);
  }
  const archivePath = path.join(resolvedDestination, 'resources/app.asar');
  const executablePath = path.join(resolvedDestination, 'Zalo.exe');
  const [copiedArchive, copiedExecutable] = await Promise.all([fs.readFile(archivePath), fs.readFile(executablePath)]);
  if (sha256(copiedArchive) !== sha256(inspected.archive) || sha256(copiedExecutable) !== sha256(inspected.executable)) {
    throw new Error('Program changed during copy; do not use this incomplete destination');
  }
  await fs.writeFile(archivePath, inspected.archivePatch.bytes);
  if (inspected.executablePatch.changed) await fs.writeFile(executablePath, inspected.executablePatch.bytes);
  const manifest = {
    format: 1, complete: true, sourceDirectory: inspected.source,
    sourceExeSha256: sha256(inspected.executable), copiedExeSha256: sha256(inspected.executablePatch.bytes),
    sourceAsarSha256: sha256(inspected.archive), copiedAsarSha256: sha256(inspected.archivePatch.bytes),
    guardChange: 'remove remote-debugging-pipe from blocked switches only',
    nativeIntegrityFuseChanged: inspected.executablePatch.changed,
    originalInstallationModified: false,
  };
  await fs.writeFile(manifestPath + '.tmp', JSON.stringify(manifest, null, 2));
  await fs.rename(manifestPath + '.tmp', manifestPath);
  return { destination: resolvedDestination, executable: executablePath, ...manifest };
}
