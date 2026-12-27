// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';

test('real archive API retains recalled files after reload and filters group media before pagination',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zcap-archive-test-'));
  const repository=new URL('../',import.meta.url);
  for(const entry of await fs.readdir(repository)) if(/\.mjs$/.test(entry)||['hook.js','viewer.html'].includes(entry)) await fs.copyFile(new URL(entry,repository),path.join(directory,entry));
  await fs.mkdir(path.join(directory,'data','media'),{recursive:true});
  const ts=Date.parse('2026-12-06T08:00:00+07:00');
  const records=[{msgId:'91',cliMsgId:'9100',fromUid:'1',conversationId:'4',msgType:'chat.file',content:{title:'Tài liệu.pdf'},ts,mediaLocal:'media/91.pdf'},
    {msgId:'92',fromUid:'2',conversationId:'5',content:'=HYPERLINK("http://evil","Click")',ts:ts+1000},
    {msgId:'93',fromUid:'2',conversationId:'4',msgType:3,content:{href:'https://voice.zdn.vn/93.aac'},ts:ts-500,mediaLocal:'media/93.aac'},
    {msgId:'96',fromUid:'1',conversationId:'4',msgType:'chat.file',content:{url:'https://file.zdn.vn/unique.pdf'},mediaLocal:'media/96.pdf',ts:ts-600},
    {msgId:'97',fromUid:'1',conversationId:'4',msgType:'chat.file',content:{url:'https://file.zdn.vn/shared.pdf'},ts:ts-700},
    {msgId:'98',fromUid:'2',conversationId:'5',msgType:'chat.file',content:{url:'https://file.zdn.vn/shared.pdf'},ts:ts-800}];
  const storageDir=path.join(directory,'ZaloData','Database','_production');
  await fs.mkdir(storageDir,{recursive:true});
  const db=new DatabaseSync(path.join(storageDir,'Storage.db'));
  db.exec("CREATE TABLE 'db-stchecksum' (checksum TEXT, url TEXT, size INTEGER, isGroup INTEGER, ts INTEGER, zname TEXT)");
  const insertFile=db.prepare("INSERT INTO 'db-stchecksum' (checksum,url,size,isGroup,ts,zname) VALUES (?,?,?,?,?,?)");
  insertFile.run('unique','https://file.zdn.vn/unique.pdf',1000,1,ts,'Unique.pdf');
  insertFile.run('shared','https://file.zdn.vn/shared.pdf',2000,1,ts,'Shared.pdf');
  db.close();
  await fs.writeFile(path.join(directory,'data','messages.jsonl'),records.map(record=>JSON.stringify(record)).join('\n'));
  await fs.writeFile(path.join(directory,'data','conversations.jsonl'),JSON.stringify({conversationId:'4',convName:'Nhóm lớp',isGroup:true})+'\n');
  await fs.writeFile(path.join(directory,'data','recalls.jsonl'),[
    JSON.stringify({at:ts+2000,type:'WIRE_RECALL',recallReason:'delete_everyone',conversationId:'4',msgIds:['91'],originals:[{msgId:'91',missing:true}]}),
    JSON.stringify({at:ts+2100,type:'WIRE_RECALL',recallReason:'undo',conversationId:'5',msgIds:['92'],originals:[{msgId:'92',missing:true}]}),
  ].join('\n')+'\n');
  await fs.writeFile(path.join(directory,'data','reactions.jsonl'),JSON.stringify({at:ts+1500,targetMsgId:'91',conversationId:'4',isGroup:true,fromUid:'2',rIcon:'/-heart',rType:5,ts:ts+1500})+'\n');
  await fs.writeFile(path.join(directory,'data','controls.jsonl'),[
    JSON.stringify({at:ts+1800,act:'rename',conversationId:'4',convName:'Nhóm lớp',actorUid:'1',isGroup:true,ts:ts+1800}),
    JSON.stringify({at:ts+1900,act:'join',conversationId:'9',convName:'Nhóm khác',actorUid:'2',isGroup:true,ts:ts+1900}),
  ].join('\n')+'\n');
  await fs.writeFile(path.join(directory,'data','media','91.pdf'),'%PDF-fixture-preserved');
  await fs.writeFile(path.join(directory,'data','media','93.aac'),'ADTS-fixture-voice');
  const reservation=net.createServer(); reservation.listen(0,'127.0.0.1'); await once(reservation,'listening');
  const port=reservation.address().port; await new Promise(resolve=>reservation.close(resolve));
  let child;
  try {
    for(let cycle=0;cycle<2;cycle++) {
      child=spawn(process.execPath,['capture-agent.mjs'],{cwd:directory,windowsHide:true,stdio:'ignore',env:{...process.env,APPDATA:directory,ZCAP_TRANSPORT:'tcp',ZCAP_CDP_PORT:'1',ZCAP_VIEWER_PORT:String(port)}});
      const origin=`http://127.0.0.1:${port}`;
      let ready=false;
      for(let attempt=0;attempt<60;attempt++) {
        try {if((await fetch(origin+'/api/stats',{signal:AbortSignal.timeout(500)})).ok){ready=true;break;}}catch{}
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      assert(ready,'fixture agent starts');
      const search=await (await fetch(origin+'/api/search?q=Nh%C3%B3m&conversation=4&limit=1')).json();
      assert.equal(search.results.length,1); assert.equal(search.results[0].msgId,'91'); assert.equal(search.results[0].isGroup,true);
      const recalled=await (await fetch(origin+'/api/recalled?conversation=4')).json();
      assert.equal(recalled.recalls[0].items[0].mediaSaved,true);assert.equal(recalled.recalls[0].items[0].convName,'Nhóm lớp');
      assert.equal(recalled.recalls[0].recallReason,'delete_everyone');
      assert.equal(recalled.recalls[0].items[0].reactions[0].icon,'/-heart');
      const eventsRes=await (await fetch(origin+'/api/events?conversation=4')).json();
      assert.equal(eventsRes.total,1);assert.equal(eventsRes.items.length,1);assert.equal(eventsRes.items[0].act,'rename');
      const reactRes=await (await fetch(origin+'/api/reactions?msgId=91')).json();
      assert.equal(reactRes.items[0].reactions[0].count,1);
      const csvText=await (await fetch(origin+'/api/export?tab=recall&format=csv')).text();
      assert(csvText.includes('delete_everyone') && csvText.includes('Nhóm lớp'));
      assert(csvText.includes('"\'=HYPERLINK('),'CSV formula injection must be escaped with leading apostrophe');
      const filteredJsonExp=await (await fetch(origin+'/api/export?tab=recall&format=json&conversation=4')).json();
      assert.equal(filteredJsonExp.count,1);assert.equal(filteredJsonExp.items[0].recallReason,'delete_everyone');
      // Verify /api/backup includes .aac voice files, reactions, and controls
      const backupBuf=Buffer.from(await (await fetch(origin+'/api/backup')).arrayBuffer());
      const {gunzipSync}=await import('node:zlib');
      const backupText=gunzipSync(backupBuf).toString('utf8');
      assert(backupText.includes('"name":"93.aac"'),'backup must include .aac voice attachments');
      assert(backupText.includes('"kind":"reaction"'),'backup must include reactions');
      assert(backupText.includes('"kind":"control"'),'backup must include controls');
      assert.equal(await (await fetch(origin+'/media/91.pdf')).text(),'%PDF-fixture-preserved');
      assert.equal(await (await fetch(origin+'/media/93.aac')).text(),'ADTS-fixture-voice');
      const media=await (await fetch(origin+`/api/media-cache?conversation=4&from=${ts}&to=${ts}&kind=file`)).json();
      assert.equal(media.total,1);assert.equal(media.items[0].url,'media/91.pdf');assert.equal(media.items[0].convName,'Nhóm lớp');
      const sharedFiles=await (await fetch(origin+'/api/files')).json();
      assert.equal(sharedFiles.items.find(file=>file.name==='Unique.pdf').convName,'Nhóm lớp');
      assert.equal(sharedFiles.items.find(file=>file.name==='Shared.pdf').conversationId,undefined,'same URL in multiple chats must stay unattributed');
      const missingFile=(await(await fetch(origin+'/api/search?q=unique')).json()).results.find(row=>row.msgId==='96');
      assert.equal(missingFile.mediaSaved,false,'a missing attachment must not be shown as saved');
      assert.equal(missingFile.media,'https://file.zdn.vn/unique.pdf');
      assert.equal(missingFile.downloadState,'failed');
      // Verify quote context appears in recalledView() and searchArchive()
      if(cycle===0){
        await fs.appendFile(path.join(directory,'data','messages.jsonl'),'\n'+JSON.stringify({msgId:'94',fromUid:'1',conversationId:'6',content:'Reply with quote',ts:ts+2500,quote:{msgId:'91',dName:'Bạn',text:'Tài liệu.pdf'}}));
        await fs.appendFile(path.join(directory,'data','messages.jsonl'),'\n'+JSON.stringify({msgId:'95',fromUid:'1',conversationId:'6',msgType:'chat.undo',content:{deleteMsg:1,globalMsgId:'95'},ts:ts+2550}));
        await fs.appendFile(path.join(directory,'data','recalls.jsonl'),JSON.stringify({at:ts+2600,type:'WIRE_RECALL',recallReason:'undo',conversationId:'6',msgIds:['94'],originals:[{msgId:'94',missing:true}]})+'\n');
        await fs.appendFile(path.join(directory,'data','recalls.jsonl'),JSON.stringify({at:ts+2650,type:'WIRE_RECALL',recallReason:'undo',conversationId:'6',msgIds:['95'],originals:[{msgId:'95',missing:true}]})+'\n');
        await fs.appendFile(path.join(directory,'data','messages.jsonl'),'\n'+JSON.stringify({msgId:'99',cliMsgId:'9999',fromUid:'1',conversationId:'6',content:'Late original fixture',ts:ts+2700})+'\n');
        await fs.appendFile(path.join(directory,'data','recalls.jsonl'),JSON.stringify({at:ts+2800,type:'WIRE_RECALL',conversationId:'6',msgIds:['pending-id'],originals:[{msgId:'pending-id',cliMsgId:'9999',missing:true}]})+'\n');
      }else{
        const qSearch=await (await fetch(origin+'/api/search?q=Reply&conversation=6')).json();
        assert.equal(qSearch.results[0].quote.text,'Tài liệu.pdf');
        const qRec=await (await fetch(origin+'/api/recalled?conversation=6')).json();
        const r94=qRec.recalls.flatMap(e=>e.items).find(i=>i.msgId==='94');
        assert.equal(r94.quote.text,'Tài liệu.pdf');
        const r95=qRec.recalls.flatMap(e=>e.items).find(i=>i.msgId==='95');
        assert.equal(r95.recovered,false,'undo payload object must never be treated as a recovered original');
        const late=qRec.recalls.flatMap(e=>e.items).find(i=>i.msgId==='99');
        assert.equal(late.recovered,true);
        assert.equal(late.text,'Late original fixture');
        const lateSearch=await (await fetch(origin+'/api/search?q=Late%20original')).json();
        assert.equal(lateSearch.results[0].recalled,true);
      }
      if(cycle===0){
        await fs.writeFile(path.join(directory,'release.json'),JSON.stringify({version:'1.5.0'}));
        const updateStatus=await(await fetch(origin+'/api/update/status')).json();
        const startupUrl = origin + '/api/settings/startup';
        const postStartup = (requestOrigin, token, body) => fetch(startupUrl, {
          method: 'POST', body,
          headers: {Origin: requestOrigin, 'Content-Type': 'application/json', 'X-Zcap-Update-Token': token},
        });
        assert.equal((await postStartup('https://example.com', updateStatus.token, '{}')).status, 403);
        assert.equal((await postStartup(origin, 'invalid', '{}')).status, 403);
        if (process.platform === 'win32') {
          assert.equal((await postStartup(origin, updateStatus.token, '{"enabled":"false"}')).status, 400);
          assert.equal((await postStartup(origin, updateStatus.token, 'x'.repeat(257))).status, 413);
        }
        const headers={'content-type':'application/json','x-zcap-update-token':updateStatus.token,origin};
        const update=await fetch(origin+'/api/update/check',{method:'POST',headers,body:'{}'});
        assert.equal(update.status,200,'EXE update works without Git or Desktop configuration');
        assert.deepEqual(await update.json(),{distribution:'exe',current:'1.5.0'});
        assert.equal((await fetch(origin+'/api/update/apply',{method:'POST',headers,body:'{}'})).status,409);
      }
      const exited=once(child,'exit');child.kill();await exited;child=null;
    }
  } finally {
    if(child){const exited=once(child,'exit');child.kill();await exited;}
    assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir())+path.sep+'zcap-archive-test-'));
    await fs.rm(directory,{recursive:true,force:true});
  }
});
