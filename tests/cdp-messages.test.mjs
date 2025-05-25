import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {CdpMessageObserver,projectSocketMessages} from '../cdp-messages.mjs';
test('socket observer captures normalized messages with independent AES fixtures and wipes keys',()=>{
  const vector=JSON.parse(fs.readFileSync(new URL('fixtures/mitm-wire.json',import.meta.url))),records=[];
  const observer=new CdpMessageObserver(record=>records.push(record));
  observer.receive('fixture',Buffer.concat([Buffer.from([1,1,0,1]),Buffer.from(JSON.stringify({key:vector.key}))]));
  const key=observer.keys.get('fixture');
  for(const mode of ['mode2','mode3'])observer.receive('fixture',Buffer.concat([Buffer.from([1,245,1,0]),Buffer.from(JSON.stringify(vector[mode]))]));
  assert.equal(records.length,2);assert.equal(records[0].data.msgId,'9007199254740995');
  const bad={...vector.mode3,data:Buffer.alloc(64).toString('base64')};
  observer.receive('fixture',Buffer.concat([Buffer.from([1,245,1,0]),Buffer.from(JSON.stringify(bad))]));
  assert.equal(records.length,2,'Unauthenticated frames must not export messages');
  assert(!JSON.stringify(records).includes(vector.key));observer.clear();assert(key.every(value=>value===0));
});
test('media-only original and recall share the exact ID without an open renderer chat',()=>{
  const original=projectSocketMessages({data:{msgs:[{msgId:'91',uidFrom:'12',idTo:'0',msgType:'chat.photo',content:{oriUrl:'https://photo.zdn.vn/fixture.jxl'}}]}})[0];
  const recall=projectSocketMessages({data:{msgs:[{msgId:'92',uidFrom:'12',idTo:'0',content:{deleteMsg:1,globalMsgId:'91'}}]}})[0];
  assert.equal(original.data.media.oriUrl,'https://photo.zdn.vn/fixture.jxl');assert.equal(recall.data.msgIds[0],original.data.msgId);
});
