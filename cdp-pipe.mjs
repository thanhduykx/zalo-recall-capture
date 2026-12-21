// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

// Chromium's pipe transport uses inherited descriptors 3/4 and NUL-delimited JSON.
// No TCP debug listener or remote-allow-origins flag is needed on the application.
export class CdpPipe extends EventEmitter {
  constructor(executable, { args = [], onOutput = () => {}, timeout = 15000 } = {}) {
    super();
    this.executable = executable;
    this.args = [...args, '--remote-debugging-pipe'];
    this.onOutput = onOutput;
    this.timeout = timeout;
    this.sequence = 0;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.sessions = new Map();
    this.closed = false;
  }

  async start() {
    this.child = spawn(this.executable, this.args, {
      stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'], windowsHide: false,
    });
    this.child.once('error', error => this.fail(error));
    this.child.once('exit', (code, signal) => this.fail(new Error(`Zalo pipe exited (${code ?? signal})`)));
    for (const stream of [this.child.stdout, this.child.stderr]) {
      stream.on('data', chunk => {
        const output = chunk.toString();
        this.onOutput(output);
        if (/refusing to start, disallowed switch:/i.test(output)) {
          this.fail(new Error('CDP_PIPE_BLOCKED: Zalo also refuses remote-debugging-pipe'));
        }
      });
    }
    this.child.stdio[3].on('error', error => this.fail(error));
    this.child.stdio[4].on('error', error => this.fail(error));
    this.child.stdio[4].on('data', chunk => this.receive(chunk));
    const version = await this.request('Browser.getVersion');
    if (!/Zalo\//.test(version.userAgent || '')) {
      this.fail(new Error('Pipe endpoint is not Zalo'));
      throw new Error('Pipe endpoint is not Zalo');
    }
    return version;
  }

  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > 32 * 1024 * 1024) {
      this.fail(new Error('CDP pipe frame exceeds 32 MiB'));
      return;
    }
    let end;
    while ((end = this.buffer.indexOf(0)) >= 0) {
      const frame = this.buffer.subarray(0, end);
      this.buffer = this.buffer.subarray(end + 1);
      if (!frame.length) continue;
      let message;
      try { message = JSON.parse(frame.toString()); }
      catch { this.fail(new Error('Malformed CDP pipe frame')); return; }
      const pending = this.pending.get(message.id);
      if (pending) {
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      } else if (message.method === 'Target.detachedFromTarget') {
        const sid = message.params?.sessionId;
        const session = sid ? this.sessions.get(sid) : undefined;
        if (sid) this.sessions.delete(sid);
        session?.onClose();
      } else if (message.sessionId) {
        this.sessions.get(message.sessionId)?.onMessage(message);
      }
    }
  }

  request(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('Zalo pipe is closed'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP pipe timeout: ${method}`));
      }, this.timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0', error => {
        if (error) this.fail(error);
      });
    });
  }

  async attach(targetId, onMessage, onClose) {
    const { sessionId } = await this.request('Target.attachToTarget', { targetId, flatten: true });
    this.sessions.set(sessionId, { onMessage, onClose });
    return sessionId;
  }

  detach(sessionId) {
    if (!sessionId) return;
    this.sessions.delete(sessionId);
    if (!this.closed) {
      this.request('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    for (const session of this.sessions.values()) session.onClose();
    this.sessions.clear();
    this.emit('closed', error);
  }
}
