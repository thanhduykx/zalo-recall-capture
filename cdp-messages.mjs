// Passive application-frame observer through the already authorized CDP session.
import {createDecipheriv} from 'node:crypto';
import {gunzipSync,inflateSync,inflateRawSync} from 'node:zlib';
import {timestampMs} from './message-time.mjs';
const LIMIT=4*1024*1024;
function json(bytes){return JSON.parse(Buffer.isBuffer(bytes)?bytes.toString('utf8'):bytes,(key,value,context)=>{
  if(['msgId','uidFrom','idTo','globalMsgId'].includes(key)&&typeof value==='number') {
    if(context?.source&&/^\d+$/.test(context.source))return context.source;
    if(!Number.isSafeInteger(value))throw new Error('Unsafe identifier');
  }return value;
});}
function inflate(raw){const options={maxOutputLength:LIMIT};if(raw[0]===31&&raw[1]===139)return gunzipSync(raw,options);if(raw.length>1&&(raw[0]&15)===8&&raw.readUInt16BE(0)%31===0)return inflateSync(raw,options);return inflateRawSync(raw,options);}
const id=value=>typeof value==='string'&&/^\d{1,128}$/.test(value)?value:Number.isSafeInteger(value)&&value>=0?String(value):null;
export function projectSocketMessages(payload,at=Date.now()) {
  const data=payload?.data||payload,records=[];
  for(const [field,group]of [['msgs',false],['groupMsgs',true]]) {
    const messages=data?.[field];if(!Array.isArray(messages)||messages.length>20000)continue;
    for(const message of messages) {
      const sender=id(message?.uidFrom),recipient=id(message?.idTo),conversation=group||sender==='0'?recipient:sender;
      if(!conversation)continue;
      const content=message.content;
      if(content&&typeof content==='object'&&'deleteMsg'in content){const target=id(content.globalMsgId);if(target)records.push({kind:'recall',at,data:{type:'WIRE_RECALL',msgIds:[target],conversationId:conversation,fromUid:sender,dName:typeof message.dName==='string'?message.dName.slice(0,256):undefined}});continue;}
      const messageId=id(message.msgId),type=message.msgType||'webchat';
      if(!messageId||!sender||/signal|e2ee|pcloud/i.test(String(type)))continue;
      let normalized=typeof content==='string'?content.slice(0,4000):null,media={};
      if(content&&typeof content==='object'){
        normalized={};
        for(const key of ['text','title','caption','description','fileName','id','catId','type'])if(['string','number'].includes(typeof content[key]))normalized[key]=typeof content[key]==='string'?content[key].slice(0,4000):content[key];
        let params={}; try {params=typeof content.params==='string'?JSON.parse(content.params):content.params || {};}catch{}
        for(const source of [content,params,content.normal]) for(const key of ['oriUrl','hdUrl','normalUrl','url','stickerUrl','thumbUrl','thumb','href','fileUrl','downloadUrl'])if(typeof source?.[key]==='string'&&source[key].length<=8192&&source[key].startsWith('https://')&&!media[key])media[key]=source[key];
      }
      if(normalized==null)continue;
      records.push({kind:'msg',at,data:{msgId:messageId,fromUid:sender,toUid:recipient||'0',conversationId:conversation,isGroup:group,convName:typeof message.groupName==='string'?message.groupName.slice(0,256):undefined,msgType:type,content:normalized,media:Object.keys(media).length?media:undefined,ts:timestampMs(message.ts),dName:typeof message.dName==='string'?message.dName.slice(0,256):''}});
    }
  }return records;
}
export class CdpMessageObserver {
  constructor(onRecord,onStatus=()=>{}){this.keys=new Map();this.onRecord=onRecord;this.onStatus=onStatus;this.counts={wireFrames:0,wireDecoded:0,wireSessionKeys:0};}
  receive(requestId,bytes){
    this.counts.wireFrames++;
    try{
      if(bytes.length<4||bytes.length>LIMIT||bytes[0]!==1)return;
      const command=bytes.readUInt16LE(1),sub=bytes[3];if(command===2||bytes.length===4)return;
      const envelope=json(bytes.subarray(4));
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
