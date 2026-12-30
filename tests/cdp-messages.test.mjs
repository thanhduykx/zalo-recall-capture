// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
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
test('socket observer handles cmd=4 keepalive, pageMsgs, delete_everyone, vanish, reactions and group controls',()=>{
  const records=[];
  const observer=new CdpMessageObserver(record=>records.push(record));
  observer.receive('k4',Buffer.concat([Buffer.from([1,4,0,1]),Buffer.from('{}')]));
  assert.equal(observer.counts.wireDecoded,0);
  const projected=projectSocketMessages({data:{
    pageMsgs:[{msgId:'701',cliMsgId:'7010',uidFrom:'55',idTo:'55',msgType:'chat.webcontent',dName:'OA',content:{title:'Hello OA'}}],
    groupMsgs:[
      {msgId:'702',uidFrom:'10',idTo:'99',msgType:'chat.delete.everyone',content:{globalMsgId:'600'}},
      {msgId:'703',uidFrom:'10',idTo:'99',e2eeStatus:3007,content:{globalMsgId:'601',cliMsgId:'6010'}},
    ],
    reactGroups:[{uidFrom:'12',idTo:'99',ts:'1796722646496',content:JSON.stringify({rType:5,rIcon:'/-heart',rMsg:[{gMsgID:600,cMsgID:6000}]})}],
    controls:[{controlId:'c1',content:{act:'rename',data:JSON.stringify({groupId:'99',groupName:'Project Alpha',sourceId:'12'})}}],
  }});
  assert(projected.some(r=>r.kind==='msg'&&r.data.msgId==='701'&&r.data.cliMsgId==='7010'));
  assert(projected.some(r=>r.kind==='recall'&&r.data.recallReason==='delete_everyone'&&r.data.msgIds[0]==='600'));
  assert(projected.some(r=>r.kind==='recall'&&r.data.recallReason==='e2ee_undo'&&r.data.msgIds[0]==='601'&&r.data.cliMsgIds[0]==='6010'));
  assert(projected.some(r=>r.kind==='reaction'&&r.data.targetMsgId==='600'&&r.data.rIcon==='/-heart'));
  assert(projected.some(r=>r.kind==='conversation'&&r.data.conversationId==='99'&&r.data.convName==='Project Alpha'));
  assert(projected.some(r=>r.kind==='control'&&r.data.act==='rename'&&r.data.conversationId==='99'));
});
test('projectSocketMessages extracts ID-only sticker URL, params.hd, quote original, and rich webcontent card',()=>{
  const records=projectSocketMessages({data:{msgs:[
    {msgId:'901',uidFrom:'12',idTo:'0',msgType:'chat.sticker',content:{id:21456,catId:10302,type:7}},
    {msgId:'902',uidFrom:'12',idTo:'0',msgType:'chat.photo',content:{title:'',href:'https://photo.zdn.vn/thumb.jpg',params:JSON.stringify({hd:'https://photo.zdn.vn/hd.jpg'})}},
    {msgId:'903',uidFrom:'0',idTo:'12',msgType:'webchat',content:'Reply',quote:{globalMsgId:'850',cliMsgId:'8500',ownerId:'12',fromD:'Alice',msg:'Pre-startup original',ts:1796743105534,cliMsgType:1}},
    {msgId:'904',uidFrom:'0',idTo:'12',msgType:'chat.webcontent',content:{title:'',action:'zinstant.bankcard',params:JSON.stringify({title:'ACB'})}},
  ]}});
  const st=records.find(r=>r.data.msgId==='901').data;
  assert.equal(st.media.stickerUrl,'https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=21456&size=130');
  const ph=records.find(r=>r.data.msgId==='902').data;
  assert.equal(ph.media.hdUrl,'https://photo.zdn.vn/hd.jpg');
  const q=records.find(r=>r.data.msgId==='850').data;
  assert.equal(q.fromQuote,true);
  assert.equal(q.content,'Pre-startup original');
  const rep=records.find(r=>r.data.msgId==='903').data;
  assert.equal(rep.quote.msgId,'850');
  assert.equal(rep.quote.text,'Pre-startup original');
  const wc=records.find(r=>r.data.msgId==='904').data;
  assert(wc.content.text.includes('[Thẻ ngân hàng]'));
});
test('projectSocketMessages parses stringified JSON media/sticker content, thumbnail.url, and stringified recall msgTypes',()=>{
  const records=projectSocketMessages({data:{msgs:[
    {msgId:'951',uidFrom:'12',idTo:'0',msgType:'chat.photo',content:JSON.stringify({title:'pic',thumbnail:{url:'https://photo.zdn.vn/t.jpg'}})},
    {msgId:'952',uidFrom:'12',idTo:'0',msgType:'webchat',content:'{"plain":true}'},
    {msgId:'953',uidFrom:'12',idTo:'0',msgType:'-27',content:{globalMsgId:'951'}},
  ]}});
  const photo=records.find(r=>r.data.msgId==='951').data;
  assert.equal(photo.media.thumbUrl,'https://photo.zdn.vn/t.jpg');
  const plain=records.find(r=>r.data.msgId==='952').data;
  assert.equal(plain.content,'{"plain":true}');
  const rec=records.find(r=>r.kind==='recall').data;
  assert.equal(rec.recallReason,'delete_everyone');
  assert.equal(rec.msgIds[0],'951');
});
test('projectSocketMessages extracts target ID from nested deleteMsg object and avoids stringifying object quotes',()=>{
  const records=projectSocketMessages({data:{msgs:[
    {msgId:'9999',cliMsgId:'99990',uidFrom:'12',idTo:'0',msgType:'webchat',ts:'1796722646496',content:{deleteMsg:{globalMsgId:'1001',cliMsgId:'17001'}}},
    {msgId:'9998',uidFrom:'12',idTo:'0',msgType:'webchat',content:'reply',quote:{globalMsgId:'800',ownerId:'12',msg:{caption:'Photo caption'}}},
  ]}});
  const rec=records.find(r=>r.kind==='recall').data;
  assert.equal(rec.msgIds[0],'1001');
  assert.equal(rec.cliMsgIds[0],'17001');
  assert.equal(rec.sentAt,1796722646496);
  const reply=records.find(r=>r.data.msgId==='9998').data;
  assert.equal(reply.quote.text,'Photo caption');
});

test('wire reactions carry sender dName and group control member lists yield names', () => {
  const records = projectSocketMessages({data:{
    reactGroups:[{uidFrom:'12',idTo:'99',dName:'Lan',ts:'1796722646496',content:JSON.stringify({rType:5,rIcon:'/-heart',rMsg:[{gMsgID:600,cMsgID:6000}]})}],
    controls:[{controlId:'c2',content:{act:'join',data:JSON.stringify({groupId:'99',groupName:'G',sourceId:'12',memberInfos:[{id:'12',dName:'Lan'},{id:'13',displayName:'Minh'},{id:'14',name:''}]})}}],
  }});
  const reaction = records.find(r => r.kind === 'reaction');
  assert.equal(reaction.data.dName, 'Lan');
  const names = records.find(r => r.kind === 'names');
  assert.deepEqual(names.data, [['12', 'Lan'], ['13', 'Minh']]);
});
