// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execute = promisify(execFile);
const STATUS_FIELDS = ['httpsResponses', 'websocketConnections', 'websocketFrames', 'decodedFrames', 'sessionKeysSeen', 'decodeErrors', 'tlsClientFailures', 'tlsServerFailures', 'droppedRecords'];
export const ZALO_HOST_PATTERN = '(^|\\.)(zalo\\.me|zaloapp\\.com|zadn\\.vn|zdn\\.vn|mdchat\\.me|pchat\\.vn|flchat\\.vn|z-cdn\\.me):[0-9]+$';

export function validateMitmRecord(record) {
  if (!record || !['msg', 'recall', 'conversation', 'reaction', 'control'].includes(record.kind) || !record.data || typeof record.data !== 'object') return false;
  const identifier = value => typeof value === 'string' && /^\d{1,128}$/.test(value);
  const validTs = value => value == null || (Number.isSafeInteger(value) && value >= 0 && value <= 4102444800000);
  const validQuote = q => q == null || (typeof q === 'object' && !Array.isArray(q) &&
    (q.msgId != null || q.cliMsgId != null) &&
    (q.msgId == null || identifier(q.msgId)) && (q.cliMsgId == null || identifier(q.cliMsgId)) &&
    (q.fromUid == null || identifier(q.fromUid)) &&
    (q.dName == null || (typeof q.dName === 'string' && q.dName.length <= 512)) &&
    (q.text == null || (typeof q.text === 'string' && q.text.length <= 2000)) &&
    validTs(q.ts));
  if (record.data.media != null && (typeof record.data.media !== 'object' || Array.isArray(record.data.media) || Object.entries(record.data.media).some(([key,value]) => !['oriUrl','hdUrl','normalUrl','url','stickerUrl','thumbUrl','thumb','href','fileUrl','downloadUrl'].includes(key) || typeof value !== 'string' || value.length > 8192 || !value.startsWith('https://')))) return false;
  if (!Number.isSafeInteger(record.at) || record.at < 0 || record.at > 4102444800000 || !identifier(record.data.conversationId)) return false;
  if (record.kind === 'msg') return identifier(record.data.msgId) && identifier(record.data.fromUid) && identifier(record.data.toUid) &&
    (record.data.cliMsgId == null || identifier(record.data.cliMsgId)) &&
    (record.data.isGroup == null || typeof record.data.isGroup === 'boolean') &&
    (record.data.fromQuote == null || typeof record.data.fromQuote === 'boolean') &&
    validQuote(record.data.quote) &&
    (record.data.convName == null || (typeof record.data.convName === 'string' && record.data.convName.length <= 512)) &&
    (record.data.fileName == null || (typeof record.data.fileName === 'string' && record.data.fileName.length <= 512)) &&
    typeof record.data.content === 'string' && record.data.content.length <= 8000 &&
    (record.data.ts === null || (Number.isSafeInteger(record.data.ts) && record.data.ts >= 0 && record.data.ts <= 4102444800000)) &&
    typeof record.data.dName === 'string' && record.data.dName.length <= 512 &&
    ((typeof record.data.msgType === 'string' && record.data.msgType.length <= 128) || Number.isSafeInteger(record.data.msgType));
  if (record.kind === 'conversation') return typeof record.data.convName === 'string' && record.data.convName.length > 0 && record.data.convName.length <= 512 && (record.data.isGroup == null || typeof record.data.isGroup === 'boolean');
  if (record.kind === 'reaction') {
    const hasMsg = record.data.targetMsgId != null && record.data.targetMsgId !== '';
    const hasCli = record.data.targetCliMsgId != null && record.data.targetCliMsgId !== '';
    return identifier(record.data.fromUid) && (hasMsg || hasCli) && (!hasMsg || identifier(record.data.targetMsgId)) && (!hasCli || identifier(record.data.targetCliMsgId)) &&
      (record.data.isGroup == null || typeof record.data.isGroup === 'boolean') && validTs(record.data.ts) &&
      typeof record.data.rIcon === 'string' && record.data.rIcon.length <= 64 && Number.isSafeInteger(record.data.rType);
  }
  if (record.kind === 'control') return typeof record.data.act === 'string' && record.data.act.length > 0 && record.data.act.length <= 64 && (record.data.convName == null || (typeof record.data.convName === 'string' && record.data.convName.length <= 512)) && (!record.data.actorUid || identifier(record.data.actorUid)) && (record.data.isGroup == null || typeof record.data.isGroup === 'boolean') && validTs(record.data.ts);
  return record.data.type === 'MITM_RECALL' && Array.isArray(record.data.msgIds) && record.data.msgIds.length > 0 && record.data.msgIds.length <= 100 && record.data.msgIds.every(identifier) && (record.data.cliMsgIds == null || (Array.isArray(record.data.cliMsgIds) && record.data.cliMsgIds.length <= 100 && record.data.cliMsgIds.every(identifier))) && (record.data.recallReason == null || (typeof record.data.recallReason === 'string' && record.data.recallReason.length <= 32)) && (record.data.fromUid == null || identifier(record.data.fromUid)) && (record.data.dName == null || (typeof record.data.dName === 'string' && record.data.dName.length <= 512)) && validTs(record.data.sentAt);
}

export class MitmTransport {
  constructor({ repository, port = 8848, python = 'python', onRecord, onStatus }) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid MITM proxy port');
    this.repository = repository; this.port = port; this.python = python;
    this.onRecord = onRecord; this.onStatus = onStatus;
    this.buffer = ''; this.child = null;
  }

  async start() {
    const directory = path.join(this.repository, 'data', 'mitm');
    await fs.mkdir(directory, { recursive: true });
    const { stdout } = await execute(this.python, [path.join(this.repository, 'mitm_ca.py'), '--directory', path.join(directory, 'ca')], { timeout: 20000, windowsHide: true, maxBuffer: 65536 });
    const ca = JSON.parse(stdout);
    if (!/^[A-F0-9]{40}$/.test(ca.thumbprint)) throw new Error('Invalid project CA metadata');
    this.ca = ca;
    const args = ['-c', 'from mitmproxy.tools.main import mitmdump; mitmdump()', '-q', '--listen-host', '127.0.0.1', '--listen-port', String(this.port),
      '--set', `confdir=${path.join(directory, 'ca')}`, '--set', 'flow_detail=0', '--set', 'termlog_verbosity=error',
      '--set', 'ssl_insecure=false', '--set', 'stream_large_bodies=2m', '--allow-hosts', ZALO_HOST_PATTERN,
      '-s', path.join(this.repository, 'mitm_addon.py')];
    this.child = spawn(this.python, args, { cwd: this.repository, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child.stderr?.resume(); // Do not log third-party error messages containing URLs/credentials.
    process.once('exit', () => this.child?.kill());
    return new Promise((resolve, reject) => {
      let ready = false;
      const timer = setTimeout(() => { this.stop(); reject(new Error('MITM proxy startup timed out')); }, 15000);
      const fail = error => {
        clearTimeout(timer);
        this.onStatus({ state: 'disconnected' });
        if (!ready) reject(error);
      };
      this.child.once('error', () => fail(new Error('Could not start Python/mitmproxy')));
      this.child.once('exit', code => fail(new Error(`MITM proxy exited (${code}); check Python and port ${this.port}`)));
      this.child.stdout.setEncoding('utf8');
      this.child.stdout.on('data', chunk => {
        this.buffer += chunk;
        if (this.buffer.length > 8 * 1024 * 1024) { this.stop(); fail(new Error('MITM record exceeds limit')); return; }
        let end;
        while ((end = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, end); this.buffer = this.buffer.slice(end + 1);
          if (!line.startsWith('ZCAP:')) continue;
          let record;
          try { record = JSON.parse(line.slice(5)); } catch { continue; }
          if (record.kind === 'mitm-status') {
            const status = { state: 'connected', proxyPort: this.port, caThumbprint: ca.thumbprint };
            for (const field of STATUS_FIELDS) if (Number.isSafeInteger(record.data?.[field]) && record.data[field] >= 0) status[field] = record.data[field];
            this.onStatus(status);
            if (!ready) { ready = true; clearTimeout(timer); resolve(ca); }
          } else if (validateMitmRecord(record)) {
            // Only the normalized whitelist crosses into the archive, never raw envelopes.
            const fieldMap = {
              msg: ['msgId', 'cliMsgId', 'fromUid', 'toUid', 'conversationId', 'isGroup', 'convName', 'fileName', 'msgType', 'content', 'ts', 'dName', 'media', 'quote', 'fromQuote'],
              recall: ['type', 'msgIds', 'cliMsgIds', 'conversationId', 'recallReason', 'fromUid', 'dName', 'sentAt'],
              conversation: ['conversationId', 'convName', 'isGroup'],
              reaction: ['targetMsgId', 'targetCliMsgId', 'conversationId', 'isGroup', 'fromUid', 'rIcon', 'rType', 'ts'],
              control: ['act', 'conversationId', 'convName', 'actorUid', 'isGroup', 'ts'],
            };
            const fields = fieldMap[record.kind] || [];
            this.onRecord({ kind: record.kind, at: record.at, data: Object.fromEntries(fields.filter(field => Object.hasOwn(record.data, field)).map(field => [field, record.data[field]])) });
          }
        }
      });
      fs.writeFile(path.join(directory, 'proxy-process.json'), JSON.stringify({ pid: this.child.pid, addon: path.join(this.repository, 'mitm_addon.py') }))
        .catch(() => { this.stop(); fail(new Error('Could not record the proxy process')); });
    });
  }

  stop() { this.child?.kill(); }
}
