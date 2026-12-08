import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline';

// A damaged record must never hide all later records.
export async function readRecords(filename, accept, onInvalid = () => {}) {
  let lineNumber = 0;
  try {
    const lines = createInterface({input:fs.createReadStream(filename), crlfDelay:Infinity});
    for await (const line of lines) {
      lineNumber++;
      if (!line.trim()) continue;
      let record;
      try { record = JSON.parse(line); } catch { onInvalid(lineNumber); continue; }
      if (!await accept(record)) onInvalid(lineNumber);
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

// Bound the queue, batch writes, and keep failed batches for an explicit retry.
export class RecordWriter {
  constructor(filename, onState = () => {}) {
    this.filename = filename; this.onState = onState; this.pending = []; this.running = null; this.failed = false; this.overflow = false;
  }
  write(line) {
    if (this.pending.length >= 10000) {
      this.overflow = true;
      this.onState('error', 'Hàng đợi lưu tin đã đầy. Hãy kiểm tra ổ đĩa và sao lưu kho đang mở.');
      return false;
    }
    this.pending.push(line);
    if (!this.failed) this.flush().catch(() => {});
    return true;
  }
  async flush() {
    if (this.running) return this.running;
    this.running = this.drain();
    try { await this.running; } finally { this.running = null; }
  }
  async drain() {
    while (this.pending.length) {
      const batch = this.pending.slice(0, 250);
      let handle;
      try {
        handle = await fs.promises.open(this.filename, 'a');
        // Separate a truncated final line left by a power failure from new records.
        const size = (await handle.stat()).size;
        if (size) {
          const reader = await fs.promises.open(this.filename, 'r');
          try { const tail = Buffer.alloc(1); await reader.read(tail,0,1,size-1); if(tail[0] !== 10) await handle.write('\n'); }
          finally { await reader.close(); }
        }
        await handle.writeFile(batch.join('')); await handle.datasync();
        this.pending.splice(0, batch.length); this.failed = false;
        this.onState(this.overflow?'error':'ready',this.overflow?'Hàng đợi từng bị đầy. Chọn Thử lưu lại để ghi lại kho đang mở.':undefined);
      } catch (error) {
        this.failed = true; this.onState('error', 'Không lưu được tin. Kiểm tra dung lượng và quyền ghi thư mục data.'); throw error;
      } finally { await handle?.close(); }
    }
  }
}

export async function atomicJson(filename, value) {
  const temporary = filename + '.pending';
  const payload = JSON.stringify(value);
  await fs.promises.writeFile(temporary, payload);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.promises.rename(temporary, filename);
      return;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) || attempt === 4) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) {
          await fs.promises.rm(temporary, { force: true }).catch(() => {});
          throw error;
        }
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  await fs.promises.writeFile(filename, payload);
  await fs.promises.rm(temporary, { force: true }).catch(() => {});
}

export async function listFiles(directory) {
  const files = [];
  for (const entry of await fs.promises.readdir(directory, {withFileTypes:true})) {
    if (!entry.isFile() || entry.name === '.gitkeep') continue;
    const filename = path.join(directory,entry.name);
    try {
      const stat = await fs.promises.stat(filename);
      files.push({name:entry.name, size:stat.size, mtime:stat.mtimeMs});
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  return files;
}

export async function trimCache(directory, maximumBytes) {
  const files = (await listFiles(directory)).sort((a,b) => a.mtime-b.mtime);
  let bytes = files.reduce((sum,file)=>sum+file.size,0), removed = 0;
  for (const file of files) {
    if (bytes <= maximumBytes) break;
    try {
      await fs.promises.unlink(path.join(directory,file.name));
      bytes -= file.size; removed++;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      bytes -= file.size;
    }
  }
  return {bytes,removed};
}
