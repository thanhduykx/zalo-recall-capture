// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip,createGunzip} from 'node:zlib';
import {createHash} from 'node:crypto';
import {listFiles} from './archive-storage.mjs';

const MAX_BYTES = 2 * 1024 ** 3;
const validName = name => typeof name === 'string' && /^[\w-][\w.-]{0,179}$/.test(name) && !name.includes('..') && /\.(png|jpe?g|gif|webp|jxl|bmp|mp4|webm|mov|mp3|m4a|aac|amr|ogg|wav|pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv|bin)$/i.test(name);
export function validBackupRecord(kind, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (kind === 'message') return ((typeof value.msgId === 'string' && value.msgId.length > 0 && value.msgId.length <= 256) || (typeof value.msgId === 'number' && Number.isSafeInteger(value.msgId))) && (!value.mediaLocal || /^media\/[\w.-]+$/.test(value.mediaLocal));
  if (kind === 'recall') return typeof value.type === 'string' && Array.isArray(value.originals) && Array.isArray(value.msgIds) && value.originals.every(item=>item && typeof item === 'object') && value.msgIds.every(id=>typeof id === 'string' || typeof id === 'number');
  if (kind === 'conversation') return typeof value.conversationId === 'string';
  if (kind === 'seen') return typeof value.key === 'string' && value.key.length <= 4096;
  if (kind === 'reaction') return (Boolean(value.targetMsgId) || Boolean(value.targetCliMsgId)) && typeof value.fromUid === 'string' && value.fromUid.length > 0 && value.fromUid.length <= 128 && (value.rIcon == null || (typeof value.rIcon === 'string' && value.rIcon.length <= 64));
  if (kind === 'control') return typeof value.act === 'string' && value.act.length > 0 && value.act.length <= 64 && typeof value.conversationId === 'string' && value.conversationId.length <= 128;
  return false;
}

// Only archive records and retained attachments are exported; never settings, logs or keys.
export async function writeBackup(destination, records, mediaDirectory) {
  async function* lines() {
    yield JSON.stringify({format:'zcap-archive',version:1})+'\n';
    for (const [kind, values] of Object.entries(records)) for (const value of values) yield JSON.stringify({kind,value})+'\n';
    for (const file of await listFiles(mediaDirectory)) {
      if (!validName(file.name)) continue;
      yield JSON.stringify({kind:'file',name:file.name})+'\n';
      const hash = createHash('sha256');
      for await (const chunk of fs.createReadStream(path.join(mediaDirectory,file.name),{highWaterMark:256*1024})) {
        hash.update(chunk); yield JSON.stringify({kind:'chunk',bytes:chunk.toString('base64')})+'\n';
      }
      yield JSON.stringify({kind:'endFile',sha256:hash.digest('hex')})+'\n';
    }
    yield JSON.stringify({kind:'complete'})+'\n';
  }
  await pipeline(Readable.from(lines()),createGzip(),destination);
}

// Validate the complete gzip (including CRC) in staging before changing the live archive.
export async function stageBackup(source, dataDirectory) {
  const staging = await fs.promises.mkdtemp(path.join(dataDirectory,'restore-'));
  const names = new Set(), checksums = {}; let total = 0, records = 0, header = false, complete = false, current = null, pending = Buffer.alloc(0);
  const recordPath = path.join(staging,'records.jsonl');
  const output = await fs.promises.open(recordPath,'w');
  async function consume(line) {
    if (complete) throw new Error('Dữ liệu thừa sau bản sao lưu.');
    const row = JSON.parse(line);
    if (!header) { if(row.format !== 'zcap-archive' || row.version !== 1) throw new Error('Định dạng sao lưu không hỗ trợ.'); header = true; return; }
    if(row.kind === 'file') {
      if(current || !validName(row.name) || names.has(row.name)) throw new Error('Tên tệp trong bản sao lưu không hợp lệ.');
      names.add(row.name); current = {name:row.name,hash:createHash('sha256'),handle:await fs.promises.open(path.join(staging,row.name),'wx')};
    } else if(row.kind === 'chunk') {
      if(!current || typeof row.bytes !== 'string' || row.bytes.length%4!==0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(row.bytes)) throw new Error('Nội dung tệp không hợp lệ.');
      const chunk = Buffer.from(row.bytes,'base64'); current.hash.update(chunk); await current.handle.writeFile(chunk);
    } else if(row.kind === 'endFile') {
      if(!current || current.hash.digest('hex') !== row.sha256) throw new Error('Tệp sao lưu bị hỏng.');
      checksums[current.name]=row.sha256;
      await current.handle.close(); current = null;
    } else if(row.kind === 'complete') { if(current) throw new Error('Tệp chưa hoàn tất.'); complete = true; }
    else {
      if(current || !validBackupRecord(row.kind,row.value) || ++records > 1000000) throw new Error('Bản ghi sao lưu không hợp lệ.');
      await output.writeFile(JSON.stringify(row)+'\n');
    }
  }
  try {
    const gunzip = createGunzip(); source.on('error',error=>gunzip.destroy(error)); source.pipe(gunzip);
    try {
      for await (const chunk of gunzip) {
        total += chunk.length; if(total > MAX_BYTES) throw new Error('Bản sao lưu vượt giới hạn giải nén 2 GiB.');
        pending = Buffer.concat([pending,chunk]); let newline;
        while((newline=pending.indexOf(10)) !== -1) { if(newline > 2*1024**2) throw new Error('Bản ghi quá lớn.'); await consume(pending.subarray(0,newline).toString('utf8')); pending = pending.subarray(newline+1); }
        if(pending.length > 2*1024**2) throw new Error('Bản ghi quá lớn.');
      }
    } finally { source.unpipe(gunzip); gunzip.destroy(); }
    if(!header || !complete || pending.length) throw new Error('Bản sao lưu chưa hoàn tất.');
    await output.close();
    return {directory:staging,recordPath,files:[...names],checksums,records};
  } catch(error) { await current?.handle.close().catch(()=>{}); await output.close().catch(()=>{}); await discardStaging(staging,dataDirectory); throw error; }
}

export async function discardStaging(staging,dataDirectory) {
  if(path.dirname(path.resolve(staging)) !== path.resolve(dataDirectory) || !path.basename(staging).startsWith('restore-')) throw new Error('Invalid staging path');
  await fs.promises.rm(staging,{recursive:true,force:true});
}
