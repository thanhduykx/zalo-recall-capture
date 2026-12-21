// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationView,filterArchive} from '../archive-query.mjs';
import {fetchAttachment} from '../media-download.mjs';
import {mergeCapturedOriginal} from '../recall-originals.mjs';
import {mediaView,messageLinks} from '../message-media.mjs';
import {projectSocketMessages} from '../cdp-messages.mjs';

const morning = Date.parse('2026-12-06T08:00:00+07:00');
test('filters before pagination, searches group names, inclusive times, missing time last in either direction',()=>{
  const rows=[{ts:null,convName:'Nhóm lớp',conversationId:'4'}, {ts:morning,convName:'Nhóm lớp',conversationId:'4'}, {ts:morning+1000,convName:'Nhóm khác',conversationId:'5'}];
  assert.deepEqual(filterArchive(rows,new URLSearchParams({q:'nhóm lớp',from:String(morning),to:String(morning),conversation:'4'})),[rows[1]]);
  assert.equal(filterArchive(rows,new URLSearchParams({sort:'asc'})).at(-1),rows[0]);
  assert.equal(filterArchive(rows,new URLSearchParams({sort:'desc'})).at(-1),rows[0]);
  assert.equal(filterArchive(rows,new URLSearchParams({from:String(morning+2000),to:String(morning)})).length,0);
  assert.equal(filterArchive([{mediaKind:'file',text:'Plain text'}],new URLSearchParams({kind:'file'})).length,0);
});

test('archive sorting evaluates each timestamp once and preserves ties',()=>{
  const rows=[{ts:morning+1000,id:1},{ts:morning,id:2},{ts:morning,id:3},{ts:null,id:4}];
  let calls=0;
  const sorted=filterArchive(rows,new URLSearchParams({sort:'asc'}),row=>{calls++;return row.ts;});
  assert.deepEqual(sorted.map(row=>row.id),[2,3,1,4]);
  assert.equal(calls,rows.length);
});

test('group identity survives wire normalization and metadata can arrive after messages',()=>{
  const record=projectSocketMessages({groupMsgs:[{msgId:'91',uidFrom:'1',idTo:'4',groupName:'Nhóm lớp',content:'hello'}]})[0].data;
  assert.equal(record.isGroup,true);
  assert.equal(conversationView(record).convName,'Nhóm lớp');
  assert.deepEqual(conversationView({conversationId:'4'},new Map([['4',{isGroup:true,convName:'Tên mới'}]])),{conversationId:'4',isGroup:true,convName:'Tên mới'});
  assert.equal(conversationView({conversationId:'unknown'}).isGroup,null);
});

test('a media-only original and saved file survive an empty recall update',()=>{
  const original={msgId:'1',msgType:'chat.file',content:{downloadUrl:'https://files.zdn.vn/document.pdf'},mediaLocal:'media/1.pdf',capturedAt:morning};
  const merged=mergeCapturedOriginal(original,{msgId:'1',msgType:20,content:'Tin nhắn đã thu hồi',media:undefined},record=>record.msgType!==20 && !!mediaView(record).media);
  assert.equal(merged.content,original.content);
  assert.equal(mediaView(merged).media,'media/1.pdf');
  assert.equal(mediaView(merged).mediaSaved,true);
});

test('keeps shared links without allowing executable URLs',()=>{
  const links=messageLinks({content:{text:'Đọc https://example.org/a?q=1',href:'javascript:alert(1)'}});
  assert.deepEqual(links,['https://example.org/a?q=1']);
  assert.deepEqual(messageLinks({content:'https://user:secret@example.org'}),[]);
});

test('file capture tries another URL, preserves extension and refuses expired/empty/oversized bodies',async()=>{
  const record={msgType:'chat.file',content:{oriUrl:'https://files.zdn.vn/expired.pdf',downloadUrl:'https://files.zdn.vn/document.docx'}};
  const calls=[];
  const attachment=await fetchAttachment(record,{fetcher:async url=>{calls.push(url);return new Response(url.includes('expired')?'expired':'document bytes',{status:url.includes('expired')?404:200});}});
  assert.equal(calls.length,2);assert.equal(attachment.extension,'.docx');assert.equal(attachment.bytes.toString(),'document bytes');
  for(const body of ['', 'too large']) await assert.rejects(fetchAttachment(record,{maxBytes:2,fetcher:async()=>new Response(body)}));
  await assert.rejects(fetchAttachment(record,{fetcher:async()=>new Response('<html>Expired</html>',{headers:{'content-type':'text/html'}})}));
});

test('attachment download releases the body of an unsuccessful CDN response',async()=>{
  let cancelled=false;
  const response=new Response(new ReadableStream({cancel(){cancelled=true;}}),{status:404});
  await assert.rejects(fetchAttachment({msgType:'chat.file',content:{url:'https://files.zdn.vn/missing.pdf'}},{fetcher:async()=>response}));
  assert.equal(cancelled,true);
});

test('blocks redirect to non-Zalo hosts and never fetches shared pages',async()=>{
  let calls=0;
  await assert.rejects(fetchAttachment({content:{url:'https://files.zdn.vn/a.pdf'}},{fetcher:async()=>{calls++;return new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}});}}));
  assert.equal(calls,1);
  await assert.rejects(fetchAttachment({msgType:'chat.link',content:{href:'https://files.zdn.vn/page'}},{fetcher:async()=>{throw new Error('Must not fetch');}}));
});

test('nested file URL survives socket capture and a thumbnail is never saved as the document',async()=>{
  const record=projectSocketMessages({groupMsgs:[{msgId:'93',uidFrom:'1',idTo:'4',msgType:'chat.file',content:{fileName:'Report.docx',thumbUrl:'https://files.zdn.vn/preview.jpg',params:JSON.stringify({downloadUrl:'https://files.zdn.vn/report.docx'})}}]})[0].data;
  assert.equal(record.media.downloadUrl,'https://files.zdn.vn/report.docx');
  assert.equal(mediaView(record).fileName,'Report.docx');
  const calls=[];
  await assert.rejects(fetchAttachment(record,{fetcher:async url=>{calls.push(url);return new Response('',{status:404});}}));
  assert.deepEqual(calls,['https://files.zdn.vn/report.docx']);
});
