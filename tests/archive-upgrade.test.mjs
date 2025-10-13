// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import {fixtureAgent} from './upgrade-fixture.mjs';

test('TCP capture verifies Zalo identity before requesting renderer targets and rechecks after reconnect',async()=>{
  let userAgent='ForeignBrowser/1',versionRequests=0,listRequests=0;
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url==='/json/version'){versionRequests++;res.end(JSON.stringify({'User-Agent':userAgent}));}
    else if(req.url==='/json/list'){listRequests++;res.end('[]');}
    else {res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let agent;
  async function until(condition){
    for(let attempt=0;attempt<100;attempt++){
      if(await condition())return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.fail('CDP state did not update');
  }
  try{
    agent=await fixtureAgent({count:0,cdpPort:server.address().port});
    const state=async()=> (await(await fetch(agent.origin+'/api/stats')).json()).connection.state;
    await until(async()=>versionRequests>0 && await state()==='disconnected');
    assert.equal(listRequests,0);
    userAgent='Zalo/fixture';
    await until(async()=>listRequests>0 && await state()==='connected');
    const acceptedLists=listRequests;
    userAgent='ForeignBrowser/2';
    await until(async()=>await state()==='disconnected');
    assert.equal(listRequests,acceptedLists);
  }finally{
    if(agent)await agent.close();
    await new Promise(resolve=>server.close(resolve));
  }
});

test('real APIs paginate, synchronize all-read, survive restart, and retain rows after corrupt records',async()=>{
  const agent=await fixtureAgent();
  try{
    const get=async url=>(await fetch(agent.origin+url)).json();
    const stats=await get('/api/stats');assert.equal(stats.messages,251);assert.equal(stats.storage.invalidRecords,1);assert.equal(stats.unread,250);
    assert.equal((await get('/api/search?q=Sau')).results[0].msgId,'after-corrupt');
    const first=await get('/api/recalled?limit=100'),second=await get('/api/recalled?limit=100&offset=100');
    assert.equal(first.total,250);assert.equal(first.recalls.length,100);assert.equal(second.recalls.length,100);
    assert.equal(new Set([...first.recalls,...second.recalls].flatMap(event=>event.items.map(item=>item.msgId))).size,200);
    const key=first.recalls[0].items[0].recallKey;
    assert.equal((await agent.post('/api/read',{keys:[key]})).status,200);
    assert.equal((await get('/api/stats')).unread,249);assert.equal((await fetch(agent.origin+'/api/recalled?snapshot=expired')).status,409);
    assert((await get('/api/recalled?limit=1')).seen.includes(key));
    assert.equal((await get('/api/recalled?unread=1')).total,249);
    const archive1=await get('/api/search?limit=100'),archive2=await get('/api/search?limit=100&offset=100');assert.equal(archive1.total,251);assert.notEqual(archive1.results[0].msgId,archive2.results[0].msgId);
    assert.equal((await agent.post('/api/read',{all:true})).status,200);assert.equal((await get('/api/recalled?unread=1')).total,0);
    await agent.stop();await agent.start();assert.equal((await get('/api/stats')).unread,0);
    const forbidden=await fetch(agent.origin+'/api/storage/clean',{method:'POST',headers:{Origin:'https://evil.example','Content-Type':'application/json'},body:'{"mode":"all"}'});assert.equal(forbidden.status,403);
    assert.equal((await agent.post('/api/storage/settings',{cacheLimitMiB:1})).status,400);
    assert.equal((await agent.post('/api/storage/settings',{cacheLimitMiB:32})).status,200);
    assert.equal((await agent.post('/api/storage/clean',{mode:'all'})).status,200);
    assert.deepEqual(await fs.readdir(path.join(agent.data,'_pngcache')),[]);assert.equal((await fs.readdir(path.join(agent.data,'media'))).length,2);
    await agent.stop();await agent.start();assert.equal((await get('/api/storage')).cacheLimitMiB,32);
  }finally{await agent.close();}
});

test('backup restore is additive, protects conflicting files and is retryable without media duplication',async()=>{
  const source=await fixtureAgent({count:3}),target=await fixtureAgent({count:0});
  try{
    await source.post('/api/read',{all:true});
    await fs.writeFile(path.join(source.data,'private.key'),'fixture-key-must-not-export');
    const backup=Buffer.from(await(await fetch(source.origin+'/api/backup')).arrayBuffer());
    await fs.writeFile(path.join(target.data,'media','1.png'),'existing-conflicting-media');
    const before=await fs.readFile(path.join(target.data,'messages.jsonl'),'utf8');
    const invalid=await target.post('/api/restore',backup.subarray(0,backup.length-6),true);assert.equal(invalid.status,400);assert.equal(await fs.readFile(path.join(target.data,'messages.jsonl'),'utf8'),before);
    let importedLog;
    for(let attempt=0;attempt<2;attempt++){
      const response=await target.post('/api/restore',backup,true);assert.equal(response.status,200,await response.text());
      const stats=await(await fetch(target.origin+'/api/stats')).json();assert.equal(stats.messages,4);assert.equal(stats.recalls,3);assert.equal(stats.unread,0);
      assert.equal(await fs.readFile(path.join(target.data,'media','1.png'),'utf8'),'existing-conflicting-media');
      assert.equal((await fs.readdir(path.join(target.data,'media'))).length,3);
      const originals=await(await fetch(target.origin+'/api/recalled')).json();const photo=originals.recalls.flatMap(event=>event.items).find(item=>item.msgId==='1');
      assert.notEqual(photo.media,'media/1.png');assert.equal((await fetch(target.origin+'/'+photo.media)).status,200);
      const messageLog=await fs.readFile(path.join(target.data,'messages.jsonl'),'utf8');
      if(attempt===0)importedLog=messageLog;
      else assert.equal(messageLog,importedLog,'repeating a restore must not append unchanged messages');
    }
    await target.stop();await target.start();const stats=await(await fetch(target.origin+'/api/stats')).json();assert.equal(stats.recalls,3);assert.equal(stats.unread,0);
    await assert.rejects(fs.stat(path.join(target.data,'private.key')));
  }finally{await source.close();await target.close();}
});
