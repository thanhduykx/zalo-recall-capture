// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Passive application-frame observer through the already authorized CDP session.
import {createDecipheriv} from 'node:crypto';
import {gunzipSync,inflateSync,inflateRawSync} from 'node:zlib';
import {timestampMs} from './message-time.mjs';
const LIMIT=4*1024*1024;
function json(bytes){return JSON.parse(Buffer.isBuffer(bytes)?bytes.toString('utf8'):bytes,(key,value,context)=>{
  if(['msgId','uidFrom','idTo','globalMsgId','cliMsgId','gMsgID','cMsgID','groupId','destId','sourceId'].includes(key)&&typeof value==='number') {
    if(context?.source&&/^\d+$/.test(context.source))return context.source;
    if(!Number.isSafeInteger(value))throw new Error('Unsafe identifier');
  }return value;
});}
function inflate(raw){const options={maxOutputLength:LIMIT};if(raw[0]===31&&raw[1]===139)return gunzipSync(raw,options);if(raw.length>1&&(raw[0]&15)===8&&raw.readUInt16BE(0)%31===0)return inflateSync(raw,options);return inflateRawSync(raw,options);}
const id=value=>typeof value==='string'&&/^\d{1,128}$/.test(value)?value:Number.isSafeInteger(value)&&value>=0?String(value):null;
function recallReasonOf(message,contentObj){
  const type=message?.msgType,tl=type!=null?String(type).toLowerCase():'';
  if(message?.e2eeStatus===3007||message?.e2eeStatus==='3007')return 'e2ee_undo';
  if(type===-27||tl==='-27'||tl==='chat.delete.everyone')return 'delete_everyone';
  if(type===-28||tl==='-28'||tl==='chat.vanish')return 'vanish';
  if(tl==='chat.delete')return 'delete';
  if(type===20||tl==='20'||tl==='chat.undo')return 'undo';
  if(contentObj&&'deleteMsg'in contentObj)return 'undo';
  return null;
}
function extractQuote(message,conversation,group,at){
  const q=message?.quote;if(!q||typeof q!=='object')return {summary:null,harvested:null};
  const qMsgId=id(q.globalMsgId||q.msgId),qCliId=id(q.cliMsgId);
  if(!qMsgId&&!qCliId)return {summary:null,harvested:null};
  const qFrom=id(q.ownerId||q.uidFrom)||'0';
  const qDname=typeof (q.fromD||q.dName)==='string'?String(q.fromD||q.dName).trim().slice(0,256):'';
  const qTs=timestampMs(q.ts);
  const rawQText=q.msg??q.text??q.content;
  let qText=(typeof rawQText==='string'?rawQText:rawQText&&typeof rawQText==='object'?(rawQText.text||rawQText.title||rawQText.caption||rawQText.description||''):'').trim().slice(0,4000);
  const qMedia={};
  let att=q.attach;if(typeof att==='string'&&att.trim().startsWith('{')){try{att=json(att);}catch{att=null;}}
  if(att&&typeof att==='object'){
    for(const key of ['oriUrl','hdUrl','normalUrl','url','stickerUrl','thumbUrl','thumb','href','fileUrl','downloadUrl'])if(typeof att[key]==='string'&&att[key].length<=8192&&att[key].startsWith('https://'))qMedia[key]=att[key];
    if(!qText)qText=String(att.title||att.description||'').trim().slice(0,4000);
  }
  const summary={};
  if(qMsgId)summary.msgId=qMsgId;
  if(qCliId)summary.cliMsgId=qCliId;
  if(qFrom)summary.fromUid=qFrom;
  if(qDname)summary.dName=qDname;
  if(qText)summary.text=qText.slice(0,1000);
  if(qTs!=null)summary.ts=qTs;
  let harvested=null;
  if(qMsgId&&(qText||Object.keys(qMedia).length)){
    const qType=(typeof q.cliMsgType==='string'||Number.isSafeInteger(q.cliMsgType))?q.cliMsgType:'webchat';
    const qTo=group||qFrom==='0'?conversation:'0';
    harvested={kind:'msg',at,data:{msgId:qMsgId,cliMsgId:qCliId||undefined,fromUid:qFrom,toUid:qTo,conversationId:conversation,isGroup:group,msgType:qType,content:qText,media:Object.keys(qMedia).length?qMedia:undefined,ts:qTs,dName:qDname,fromQuote:true}};
  }
  return {summary:Object.keys(summary).length?summary:null,harvested};
}
export function projectSocketMessages(payload,at=Date.now()) {
  const data=payload?.data||payload,records=[];
  for(const [field,group]of [['msgs',false],['groupMsgs',true],['pageMsgs',false]]) {
    const messages=data?.[field];if(!Array.isArray(messages)||messages.length>20000)continue;
    for(const message of messages) {
      if(!message||typeof message!=='object')continue;
      const sender=id(message.uidFrom),recipient=id(message.idTo);
      const content=message.content;
      let contentObj=content&&typeof content==='object'?content:null;
      if(!contentObj&&typeof content==='string'&&content.startsWith('{')&&content.endsWith('}')){try{const p=json(content);if(p&&typeof p==='object')contentObj=p;}catch{}}
      const delObj=contentObj?.deleteMsg&&typeof contentObj.deleteMsg==='object'?contentObj.deleteMsg:null;
      const destOverride=id(delObj?.destId||contentObj?.destId);
      const conversation=destOverride&&destOverride!=='0'&&(!recipient||recipient==='0')?destOverride:(group||sender==='0'?recipient:sender);
      if(!conversation)continue;
      const reason=recallReasonOf(message,contentObj);
      if(reason){
        const target=id(delObj?.globalMsgId||delObj?.msgId||contentObj?.globalMsgId||message.globalMsgId||contentObj?.msgId||message.msgId);
        const targetCli=id(delObj?.cliMsgId||contentObj?.cliMsgId||message.cliMsgId);
        const sentAt=timestampMs(message.ts);
        if(target||targetCli)records.push({kind:'recall',at,data:{type:'WIRE_RECALL',recallReason:reason,msgIds:[target||targetCli],cliMsgIds:targetCli?[targetCli]:undefined,conversationId:conversation,fromUid:sender,dName:typeof message.dName==='string'?message.dName.slice(0,256):undefined,sentAt:sentAt??undefined}});
        continue;
      }
      const messageId=id(message.msgId),type=message.msgType||'webchat';
      if(!messageId||!sender||/signal|e2ee|pcloud/i.test(String(type)))continue;
      const cliMsgId=id(message.cliMsgId);
      let normalized=typeof content==='string'?content.slice(0,4000):null,media={};
      const structuredKeys=['oriUrl','hdUrl','normalUrl','url','stickerUrl','thumbUrl','thumb','href','fileUrl','downloadUrl','params','catId','action','normal','thumbnail'];
      const structuredContent=content&&typeof content==='object'?content:(contentObj&&!Array.isArray(contentObj)&&structuredKeys.some(k=>Object.hasOwn(contentObj,k))?contentObj:null);
      if(structuredContent){
        normalized={};
        for(const key of ['text','title','caption','description','fileName','id','catId','type'])if(['string','number'].includes(typeof structuredContent[key]))normalized[key]=typeof structuredContent[key]==='string'?structuredContent[key].slice(0,4000):structuredContent[key];
        let params={}; try {params=typeof structuredContent.params==='string'?JSON.parse(structuredContent.params):structuredContent.params || {};}catch{}
        for(const source of [structuredContent,params,structuredContent.normal,structuredContent.thumbnail]) for(const key of ['oriUrl','hdUrl','hd','normalUrl','url','stickerUrl','thumbUrl','thumb','href','fileUrl','downloadUrl']){const outKey=key==='hd'?'hdUrl':(source===structuredContent.thumbnail&&key==='url'?'thumbUrl':key);if(typeof source?.[key]==='string'&&source[key].length<=8192&&source[key].startsWith('https://')&&!media[outKey])media[outKey]=source[key];}
        if(normalized.id!=null&&/^\d{1,128}$/.test(String(normalized.id))&&normalized.catId!=null&&!media.stickerUrl){media.stickerUrl=`https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=${String(normalized.id)}&size=130`;}
        const hasText=['text','title','caption','description'].some(k=>typeof normalized[k]==='string'&&normalized[k].trim());
        if(!hasText&&!Object.keys(media).length){
          const actionName=String(structuredContent.action||'').trim();
          const pTitle=params&&typeof params==='object'?String(params.title||params.desc||params.description||'').trim():'';
          if(actionName==='zinstant.bankcard')normalized.text='[Thẻ ngân hàng]'+(pTitle?' '+pTitle.slice(0,200):'');
          else if(type==='chat.webcontent'||actionName.startsWith('zinstant.'))normalized.text=pTitle?pTitle.slice(0,4000):(actionName?`[Thẻ tương tác: ${actionName.slice(0,64)}]`:'[Nội dung thẻ]');
        }
      }
      if(normalized==null)continue;
      const {summary:quoteSummary,harvested:quoteMsg}=extractQuote(message,conversation,group,at);
      if(quoteMsg)records.push(quoteMsg);
      records.push({kind:'msg',at,data:{msgId:messageId,cliMsgId:cliMsgId||undefined,fromUid:sender,toUid:recipient||'0',conversationId:conversation,isGroup:group,convName:typeof message.groupName==='string'?message.groupName.slice(0,256):undefined,msgType:type,content:normalized,media:Object.keys(media).length?media:undefined,quote:quoteSummary||undefined,ts:timestampMs(message.ts),dName:typeof message.dName==='string'?message.dName.slice(0,256):''}});
    }
  }
  for(const [rkey,group] of [['reacts',false],['reactGroups',true]]){
    const reacts=data?.[rkey];if(!Array.isArray(reacts)||reacts.length>5000)continue;
    for(const item of reacts){
      if(!item||typeof item!=='object')continue;
      const sender=id(item.uidFrom),recipient=id(item.idTo),conversation=group||sender==='0'?recipient:sender;
      if(!conversation||!sender)continue;
      let rc=item.content;if(typeof rc==='string'){try{rc=json(rc);}catch{rc=null;}}
      if(!rc||typeof rc!=='object')continue;
      const rIcon=typeof rc.rIcon==='string'?rc.rIcon.slice(0,32):'',rType=Number.isSafeInteger(rc.rType)?rc.rType:0;
      const rawReactName=item.dName??item.displayName??item.fromD??item.fromName??item.zName;
      const rDname=typeof rawReactName==='string'&&rawReactName.trim()?rawReactName.trim().slice(0,256):'';
      const targets=Array.isArray(rc.rMsg)?rc.rMsg:[];
      for(const t of targets.slice(0,20)){
        const targetMsgId=id(t?.gMsgID||t?.globalMsgId||t?.msgId),targetCliMsgId=id(t?.cMsgID||t?.cliMsgId);
        if(!targetMsgId&&!targetCliMsgId)continue;
        records.push({kind:'reaction',at,data:{targetMsgId:targetMsgId||'',targetCliMsgId:targetCliMsgId||'',conversationId:conversation,isGroup:group,fromUid:sender,dName:rDname||undefined,rIcon,rType,ts:timestampMs(item.ts)}});
      }
    }
  }
  const controls=data?.controls;
  if(Array.isArray(controls)&&controls.length<=5000){
    for(const item of controls){
      if(!item||typeof item!=='object')continue;
      let cobj=item.content;if(typeof cobj==='string'&&cobj.startsWith('{')){try{cobj=json(cobj);}catch{cobj=null;}}
      if(!cobj||typeof cobj!=='object')continue;
      const act=String(cobj.act||cobj.action||'').slice(0,64).toLowerCase();
      let inner=cobj.data;if(typeof inner==='string'&&inner.startsWith('{')){try{inner=json(inner);}catch{inner={};}}
      inner=inner&&typeof inner==='object'?inner:{};
      const groupId=id(inner.groupId||item.idTo);
      const groupName=typeof inner.groupName==='string'?inner.groupName.trim().slice(0,256):'';
      if(groupId&&groupName)records.push({kind:'conversation',at,data:{conversationId:groupId,convName:groupName,isGroup:true}});
      if(/undo|recall|delete_everyone|vanish/.test(act)){
        const target=id(inner.globalMsgId||inner.msgId||item.globalMsgId);
        const targetCli=id(inner.cliMsgId||item.cliMsgId);
        const conv=id(inner.groupId||inner.destId||item.idTo||item.uidFrom);
        if((target||targetCli)&&conv)records.push({kind:'recall',at,data:{type:'WIRE_RECALL',recallReason:act.includes('delete_everyone')?'delete_everyone':act.includes('vanish')?'vanish':'undo',msgIds:[target||targetCli],cliMsgIds:targetCli?[targetCli]:undefined,conversationId:conv,fromUid:id(inner.sourceId||inner.uidFrom||item.uidFrom)||undefined}});
      }else if(act&&groupId){
        const actorUid=id(inner.sourceId||inner.creatorId||item.uidFrom)||'';
        let actorName='';
        // Group member arrays often carry uid -> display name pairs. Harvest all
        // of them so reaction authors and group events resolve to real names.
        const memberPairs=[];
        for(const mk of ['updateMembers','memberInfos','members','memVerList','mems']){
          const arr=inner[mk];
          if(!Array.isArray(arr))continue;
          for(const mem of arr.slice(0,200)){
            if(!mem||typeof mem!=='object')continue;
            const mid=id(mem.id||mem.uid||mem.userId);
            const raw=mem.dName??mem.name??mem.displayName??mem.zName;
            const mn=typeof raw==='string'?raw.trim().slice(0,256):'';
            if(mid&&mn)memberPairs.push([mid,mn]);
          }
        }
        if(memberPairs.length)records.push({kind:'names',at,data:memberPairs});
        for(const nk of ['sourceName','dName','fromName','creatorName','name']){
          const nv=inner[nk];
          if(typeof nv==='string'&&nv.trim()){actorName=nv.trim().slice(0,256);break;}
        }
        if(!actorName){ // some join/leave events carry affected members with names
          for(const mk of ['updateMembers','memberInfos','members','memVerList','mems']){
            const arr=inner[mk];
            if(!Array.isArray(arr))continue;
            for(const mem of arr){
              if(!mem||typeof mem!=='object')continue;
              const mid=id(mem.id||mem.uid||mem.userId);
              const raw=mem.dName||mem.name||mem.displayName;
              const mn=typeof raw==='string'?raw.trim():'';
              if(mn){actorName=mn.slice(0,256);if(mid&&mid===actorUid)break;}
            }
            if(actorName)break;
          }
        }
        records.push({kind:'control',at,data:{act,conversationId:groupId,convName:groupName,actorUid,actorName:actorName||undefined,isGroup:true,ts:timestampMs(item.ts)||at}});
      }
    }
  }
  return records;
}
export class CdpMessageObserver {
  constructor(onRecord,onStatus=()=>{}){this.keys=new Map();this.onRecord=onRecord;this.onStatus=onStatus;this.counts={wireFrames:0,wireDecoded:0,wireSessionKeys:0};}
  receive(requestId,bytes){
    this.counts.wireFrames++;
    try{
      if(bytes.length<4||bytes.length>LIMIT||bytes[0]!==1)return;
      const command=bytes.readUInt16LE(1),sub=bytes[3];if(command===2||command===4||bytes.length===4)return;
      const envelope=json(bytes.subarray(4));
      // Tolerant handshake capture: future builds may change cmd/sub but the
      // AUTHEN envelope still carries the base64 session key.
      if(typeof envelope.key==='string'){const key=Buffer.from(envelope.key,'base64');if(key.length===16||key.length===32){this.close(requestId);this.keys.set(requestId,key);this.counts.wireSessionKeys++;return;}}
      if(command===1&&sub===1){const key=Buffer.from(envelope.key||'','base64');if(![16,32].includes(key.length))return;this.close(requestId);this.keys.set(requestId,key);this.counts.wireSessionKeys++;return;}
      const mode=envelope.encrypt;if(![0,1,2,3].includes(mode))return;
      let payload;
      if(mode===0)payload=typeof envelope.data==='string'?json(envelope.data):envelope.data;
      else{
        if(typeof envelope.data!=='string'||envelope.data.length>LIMIT)return;
        let raw=Buffer.from(mode>=2?decodeURIComponent(envelope.data):envelope.data,'base64');
        if(mode>=2){const key=this.keys.get(requestId);if(!key||raw.length<48)return;const decipher=createDecipheriv(`aes-${key.length*8}-gcm`,key,raw.subarray(0,16));decipher.setAAD(raw.subarray(16,32));decipher.setAuthTag(raw.subarray(-16));raw=Buffer.concat([decipher.update(raw.subarray(32,-16)),decipher.final()]);}
        payload=json(mode===3?raw:inflate(raw));
      }
      this.counts.wireDecoded++;for(const record of projectSocketMessages(payload))this.onRecord(record);
    }catch{/* Unsupported/control frames and authentication failures export no data. */}
    finally{this.onStatus({...this.counts});}
  }
  close(requestId){this.keys.get(requestId)?.fill(0);this.keys.delete(requestId);}
  clear(){for(const key of this.keys.values())key.fill(0);this.keys.clear();}
}
