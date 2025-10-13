// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Readable,Writable} from 'node:stream';
import {gzipSync,gunzipSync} from 'node:zlib';
import {readRecords,RecordWriter,trimCache,atomicJson} from '../archive-storage.mjs';
import {writeBackup,stageBackup,discardStaging} from '../archive-backup.mjs';
import {fetchAttachment} from '../media-download.mjs';

async function temporary(run){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zcap-storage-test-'));
  try{await run(directory);}finally{assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir())+path.sep+'zcap-storage-test-'));await fs.rm(directory,{recursive:true,force:true});}
}
test('corrupt JSONL rows do not hide later records; append separates a truncated tail',()=>temporary(async directory=>{
  const filename=path.join(directory,'records.jsonl');await fs.writeFile(filename,'{"id":1}\nBROKEN\n{"id":2}\n{"id":');
  const records=[],invalid=[];await readRecords(filename,row=>{records.push(row.id);return true;},line=>invalid.push(line));
  assert.deepEqual(records,[1,2]);assert.deepEqual(invalid,[2,4]);
  const writer=new RecordWriter(filename);writer.write('{"id":3}\n');await writer.flush();
  const recovered=[];await readRecords(filename,row=>{recovered.push(row.id);return true;});assert.deepEqual(recovered,[1,2,3]);
}));
test('disk write failure retains the pending batch and an explicit retry persists it',()=>temporary(async directory=>{
  const parent=path.join(directory,'unavailable'),states=[];
  const writer=new RecordWriter(path.join(parent,'records.jsonl'),state=>states.push(state));
  writer.write('{"id":1}\n');await assert.rejects(writer.flush());assert.equal(writer.pending.length,1);assert(states.includes('error'));
  await fs.mkdir(parent);await writer.flush();assert.equal(writer.pending.length,0);assert.equal(states.at(-1),'ready');
  assert.equal(await fs.readFile(writer.filename,'utf8'),'{"id":1}\n');
}));
test('failed configuration replacement preserves the previous file',async t=>temporary(async directory=>{
  const filename=path.join(directory,'settings.json');
  await fs.writeFile(filename,'{"cacheLimitMiB":512}');
  const rename=t.mock.method(fs,'rename',async()=>{throw Object.assign(new Error('busy'),{code:'EBUSY'});});
  try{
    await assert.rejects(atomicJson(filename,{cacheLimitMiB:32}),{code:'EBUSY'});
    assert.equal(await fs.readFile(filename,'utf8'),'{"cacheLimitMiB":512}');
    assert.equal(rename.mock.callCount(),5);
    assert.deepEqual(await fs.readdir(directory),['settings.json']);
  }finally{rename.mock.restore();}
}));
test('streamed archive backup round trips media and records; excludes settings and keys',()=>temporary(async directory=>{
  const media=path.join(directory,'media');await fs.mkdir(media);const payload=Buffer.alloc(800000,37);await fs.writeFile(path.join(media,'photo.png'),payload);await fs.writeFile(path.join(media,'voice.aac'),Buffer.from('ADTS'));await fs.writeFile(path.join(media,'private.key'),'never-export');
  const chunks=[];const destination=new Writable({write(chunk,encoding,next){chunks.push(chunk);next();}});
  await writeBackup(destination,{message:[{msgId:'1',content:'fixture',mediaLocal:'media/photo.png'}],recall:[],conversation:[],seen:[{key:'fixture-key'}],reaction:[{targetMsgId:'1',fromUid:'2',rIcon:'/-heart',rType:5}],control:[{act:'join',conversationId:'99'}]},media);
  const compressed=Buffer.concat(chunks);assert(!gunzipSync(compressed).includes(Buffer.from('never-export')));
  const staged=await stageBackup(Readable.from([compressed]),directory);
  assert.deepEqual(staged.files.sort(),['photo.png','voice.aac']);assert.equal(staged.records,4);assert.deepEqual(await fs.readFile(path.join(staged.directory,'photo.png')),payload);
  await discardStaging(staged.directory,directory);
}));
test('restore rejects traversal, damaged checksums, truncated gzip and unfinished backups before commit',()=>temporary(async directory=>{
  const pack=rows=>gzipSync(rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  const header={format:'zcap-archive',version:1};
  for(const rows of [
    [header,{kind:'file',name:'../outside.png'}],
    [header,{kind:'file',name:'a.png'},{kind:'chunk',bytes:'eA=='},{kind:'endFile',sha256:'wrong'},{kind:'complete'}],
    [header,{kind:'message',value:{msgId:'1',content:'fixture'}}],
    [header,{kind:'message',value:null},{kind:'complete'}],
    [header,{kind:'file',name:'script.ps1'}]
  ])await assert.rejects(stageBackup(Readable.from([pack(rows)]),directory));
  const complete=pack([header,{kind:'complete'}]);await assert.rejects(stageBackup(Readable.from([complete.subarray(0,complete.length-4)]),directory));
  assert.deepEqual(await fs.readdir(directory),[],'failed staging directories are cleaned');
}));
test('cache trimming keeps archive attachments and removes oldest derived files only',()=>temporary(async directory=>{
  const cache=path.join(directory,'cache'),media=path.join(directory,'media');await fs.mkdir(cache);await fs.mkdir(media);
  await fs.writeFile(path.join(cache,'old.png'),'1234');await fs.utimes(path.join(cache,'old.png'),new Date(0),new Date(0));await fs.writeFile(path.join(cache,'new.png'),'5678');await fs.writeFile(path.join(media,'retained.png'),'retained');
  assert.deepEqual(await trimCache(cache,4),{bytes:4,removed:1});assert.deepEqual(await fs.readdir(cache),['new.png']);assert.equal(await fs.readFile(path.join(media,'retained.png'),'utf8'),'retained');
}));
test('attachment streaming saves atomically and removes temporary data after an oversized response',()=>temporary(async directory=>{
  const record={msgType:'chat.file',content:{fileUrl:'https://file.zalo.me/fixture.pdf'}};
  const attachment=await fetchAttachment(record,{directory,basename:'fixture',fetcher:async()=>new Response(Buffer.alloc(300000,65),{headers:{'content-type':'application/pdf'}})});
  assert.equal(attachment.size,300000);assert.equal((await fs.stat(path.join(directory,'fixture.pdf'))).size,300000);assert.equal(attachment.bytes,undefined);
  await assert.rejects(fetchAttachment(record,{directory,basename:'too-large',maxBytes:10,fetcher:async()=>new Response('this is too long')}));
  assert.deepEqual(await fs.readdir(directory),['fixture.pdf']);
}));
