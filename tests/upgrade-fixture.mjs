// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

export async function fixtureAgent({count=250,cdpPort=1}={}){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zcap-upgrade-test-'));
  const repository=new URL('../',import.meta.url);
  for(const entry of await fs.readdir(repository))if(/\.mjs$/.test(entry)||['hook.js','viewer.html'].includes(entry))await fs.copyFile(new URL(entry,repository),path.join(directory,entry));
  const data=path.join(directory,'data');await fs.mkdir(path.join(data,'media'),{recursive:true});await fs.mkdir(path.join(data,'_pngcache'),{recursive:true});
  const ts=Date.parse('2026-12-06T10:00:00+07:00');
  const messages=Array.from({length:count},(_,index)=>({msgId:String(index+1),content:'Tin thử '+(index+1),ts:ts+index*1000,conversationId:'fixture-group',dName:'Người gửi thử'}));
  if(count){messages[0].msgType='chat.photo';messages[0].mediaLocal='media/1.png';messages[1].msgType='chat.photo';messages[1].mediaLocal='media/2.png';}
  const recalls=messages.map(message=>({type:'WIRE_RECALL',at:message.ts+10000,conversationId:'fixture-group',msgIds:[message.msgId],originals:[{...message}]}));
  const png=await fs.readFile(new URL('assets/recall-icon.png',repository));
  await fs.mkdir(path.join(directory,'assets'));for(const name of ['recall-icon.png','recall-tray.ico'])await fs.copyFile(new URL('assets/'+name,repository),path.join(directory,'assets',name));
  await fs.writeFile(path.join(data,'messages.jsonl'),messages.map(message=>JSON.stringify(message)).join('\n')+'\nBROKEN\n'+JSON.stringify({msgId:'after-corrupt',content:'Sau dòng hỏng',ts})+'\n');
  await fs.writeFile(path.join(data,'recalls.jsonl'),recalls.map(recall=>JSON.stringify(recall)).join('\n')+'\n');
  await fs.writeFile(path.join(data,'conversations.jsonl'),JSON.stringify({conversationId:'fixture-group',convName:'Nhóm kiểm thử',isGroup:true})+'\n');
  await fs.writeFile(path.join(data,'media','1.png'),png);await fs.writeFile(path.join(data,'media','2.png'),png);await fs.writeFile(path.join(data,'_pngcache','generated.png'),png);
  const reservation=net.createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
  const origin='http://127.0.0.1:'+port;
  let child;
  async function start(){
    child=spawn(process.execPath,['capture-agent.mjs'],{cwd:directory,windowsHide:true,stdio:'ignore',env:{...process.env,APPDATA:directory,ZCAP_TRANSPORT:'tcp',ZCAP_CDP_PORT:String(cdpPort),ZCAP_VIEWER_PORT:String(port)}});
    for(let attempt=0;attempt<100;attempt++){
      try{if((await fetch(origin+'/api/stats',{signal:AbortSignal.timeout(500)})).ok)return;}catch{}
      if(child.exitCode!==null)throw new Error('Fixture agent exited');await new Promise(resolve=>setTimeout(resolve,30));
    }
    throw new Error('Fixture agent failed to start');
  }
  async function stop(){if(child && child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}child=null;}
  async function post(endpoint,input={},binary=false){
    const status=await(await fetch(origin+'/api/update/status')).json();
    return fetch(origin+endpoint,{method:'POST',headers:{Origin:origin,'Content-Type':binary?'application/octet-stream':'application/json','X-Zcap-Update-Token':status.token},body:binary?input:JSON.stringify(input)});
  }
  await start();
  return {directory,data,origin,post,start,stop,async close(){await stop();if(path.dirname(directory)!==os.tmpdir()||!path.basename(directory).startsWith('zcap-upgrade-test-'))throw new Error('Unsafe fixture cleanup');await fs.rm(directory,{recursive:true,force:true});}};
}
