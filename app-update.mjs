import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
const execute=promisify(execFile);
export const UPDATE_SOURCE='https://github.com/thanhduykx/zalo-recall-capture.git';
const updateRef='refs/remotes/zcap-update/main';
export class UpdateError extends Error {}
export async function gitUpdateCommand(repository,args) {
  try{return (await execute('git',['-C',repository,...args],{windowsHide:true,timeout:45000,maxBuffer:1024*1024,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})).stdout.trim();}
  catch{throw new UpdateError('Không thực hiện được thao tác Git. Kiểm tra Git và kết nối mạng.');}
}
export async function inspectUpdate(repository,{fetch=false,source=UPDATE_SOURCE}={}) {
  const branch=await gitUpdateCommand(repository,['branch','--show-current']);
  const current=await gitUpdateCommand(repository,['rev-parse','HEAD']);
  const dirty=!!await gitUpdateCommand(repository,['status','--porcelain','--untracked-files=normal']);
  if(branch!=='main')throw new UpdateError('Chỉ cập nhật trực tiếp khi thư mục đang ở nhánh main.');
  if(dirty)throw new UpdateError('Thư mục mã có thay đổi riêng. Hãy lưu/commit các thay đổi trước; công cụ không ghi đè.');
  if(fetch)await gitUpdateCommand(repository,['fetch','--no-tags',source,`main:${updateRef}`]);
  let latest;
  try{latest=await gitUpdateCommand(repository,['rev-parse',updateRef]);}
  catch{if(fetch)throw new UpdateError('Chưa xác định được bản mới. Hãy kiểm tra kết nối rồi thử lại.');return {current:current.slice(0,7),available:false,checked:false};}
  const mergeBase=await gitUpdateCommand(repository,['merge-base','HEAD',updateRef]);
  if(mergeBase!==current)throw new UpdateError('Nhánh main có commit riêng hoặc khác lịch sử. Cần cập nhật thủ công để giữ thay đổi.');
  const behind=Number(await gitUpdateCommand(repository,['rev-list','--count',`HEAD..${updateRef}`]));
  return {current:current.slice(0,7),latest:latest.slice(0,7),target:latest,available:current!==latest,behind,checked:true};
}
export async function applyFastForward(repository,target,{source=UPDATE_SOURCE}={}) {
  if(!/^[a-f0-9]{40}$/.test(target||''))throw new UpdateError('Mã bản cập nhật không hợp lệ.');
  const check=await inspectUpdate(repository,{fetch:true,source});
  if(check.target!==target)throw new UpdateError('Bản mới đã thay đổi. Hãy kiểm tra cập nhật lại trước khi cài.');
  if(!check.available)return false;
  await gitUpdateCommand(repository,['merge','--ff-only',target]);
  return true;
}
export function updateStatePath(repository){return path.join(repository,'data','app-update.json');}
export async function writeUpdateState(repository,state){
  const filename=updateStatePath(repository);
  const temporary=filename+'.tmp';
  await fs.mkdir(path.dirname(filename),{recursive:true});
  await fs.writeFile(temporary,JSON.stringify({...state,at:Date.now()}));
  await fs.rename(temporary,filename);
}
export async function readUpdateState(repository){try{return JSON.parse(await fs.readFile(updateStatePath(repository),'utf8'));}catch{return {phase:'idle'};}}
export function launchUpdateWorker(repository,target,viewerPort){
  const child=spawn(process.execPath,[path.join(repository,'update-worker.mjs'),target,String(viewerPort)],{cwd:repository,detached:true,windowsHide:true,stdio:'ignore'});
  child.unref();return child;
}
