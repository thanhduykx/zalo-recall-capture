// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
const EARLIEST = Date.UTC(2000,0,1);
const LATEST = Date.UTC(2100,0,1);
export function timestampMs(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  if (!['number','string'].includes(typeof value)) return null;
  if (typeof value === 'string' && !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const raw = Number(value);
  const milliseconds = raw < 1e11 ? raw * 1000 : raw;
  return Number.isFinite(milliseconds) && milliseconds >= EARLIEST && milliseconds < LATEST ? Math.trunc(milliseconds) : null;
}
export function sentTime(record) {
  for (const value of [record?.ts,record?.full?.serverTime,record?.full?.sendDttm]) {
    const time = timestampMs(value);
    if (time != null) return time;
  }
  // localDttm can be a cache/sync time; it is not proof of the send time.
  return null;
}
export function recallTimeline(event) {
  if (event.type === 'HISTORY_RECALL') {
    const times = [event.sentAt,...(event.items || []).map(item=>item.ts)].map(timestampMs).filter(value=>value!=null);
    return {timelineAt:times.length ? Math.max(...times) : null,timeKind:'history'};
  }
  return {timelineAt:timestampMs(event.at),timeKind:'observed-recall'};
}
export function newestFirst(records, getTime) {
  return records.map((record,index)=>({record,index,time:timestampMs(getTime(record))})).sort((a,b)=>{
    if(a.time==null&&b.time==null)return a.index-b.index;
    if(a.time==null)return 1;
    if(b.time==null)return -1;
    return b.time-a.time || a.index-b.index;
  }).map(item=>item.record);
}
