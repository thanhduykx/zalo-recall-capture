// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { parseArgs } from 'node:util';
import { inspectRuntime, prepareRuntimeCopy, sha256 } from './runtime-copy.mjs';

try {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, destination: { type: 'string' }, create: { type: 'boolean', default: false },
  } });
  if (!values.source) throw new Error('Usage: node prepare-runtime-copy.mjs --source <Zalo-version-directory> [--destination <NEW-directory> --create]');
  if (values.create) {
    if (!values.destination) throw new Error('--create requires --destination (a new, separate directory)');
    console.log(JSON.stringify(await prepareRuntimeCopy(values.source, values.destination), null, 2));
  } else {
    const inspected = await inspectRuntime(values.source);
    console.log(JSON.stringify({
      inspectionOnly: true, recognizedGuard: true, source: inspected.source,
      sourceExeSha256: sha256(inspected.executable), sourceAsarSha256: sha256(inspected.archive),
      wouldChangeNativeIntegrityFuse: inspected.executablePatch.changed,
      notice: 'Only --create writes a separate program copy. An integrity-fuse change invalidates the copied EXE signature.',
    }, null, 2));
  }
} catch (error) {
  console.error(`Runtime copy failed: ${error.message}`);
  process.exitCode = 1;
}
