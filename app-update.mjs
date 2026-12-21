// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
const execute=promisify(execFile);
export const UPDATE_SOURCE='https://github.com/thanhduykx/zalo-recall-capture.git';
const updateRef='refs/remotes/zcap-update/main';
export class UpdateError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'UpdateError';
  }
}
const gitExecOptions = { windowsHide: true, timeout: 45000, maxBuffer: 1024 * 1024 };
export async function gitUpdateCommand(repository, args) {
  const runGit = gitArgs => execute('git', ['-C', repository, ...gitArgs], {
    ...gitExecOptions,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  try {
    return (await runGit(args)).stdout.trim();
  } catch (error) {
    if (args[0] === 'fetch') {
      try {
        return (await runGit(['-c', 'http.version=HTTP/1.1', ...args])).stdout.trim();
      } catch {}
    }
    throw new UpdateError('Không thực hiện được thao tác Git. Kiểm tra Git và kết nối mạng.', { cause: error });
  }
}
export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
export function sameRepositoryPath(a, b) {
  if (!a || !b) return false;
  const resolvedA = path.resolve(String(a));
  const resolvedB = path.resolve(String(b));
  return process.platform === 'win32' ? resolvedA.toLowerCase() === resolvedB.toLowerCase() : resolvedA === resolvedB;
}
export async function readDesktopSettings(repository) {
  const settingsPath = path.join(repository, 'data', 'desktop-settings.json');
  let raw;
  try {
    raw = await fs.readFile(settingsPath, 'utf8');
  } catch {
    throw new UpdateError('Thiếu cấu hình desktop (data/desktop-settings.json). Hãy mở hoặc cài lại shortcut Zalo Recall.');
  }
  let parsed;
  try {
    parsed = JSON.parse(stripBom(raw));
  } catch {
    throw new UpdateError('Tệp cấu hình desktop (data/desktop-settings.json) không hợp lệ. Hãy cài lại shortcut Zalo Recall.');
  }
  const viewerPort = Number(parsed?.viewerPort);
  if (!parsed || typeof parsed.zaloExe !== 'string' || !parsed.zaloExe.trim() || !Number.isInteger(viewerPort) || viewerPort < 1 || viewerPort > 65535) {
    throw new UpdateError('Cấu hình desktop thiếu đường dẫn Zalo.exe hoặc cổng viewer không hợp lệ.');
  }
  return { ...parsed, viewerPort };
}
export async function hasDependencyChanges(repository, before, after) {
  const changed = await gitUpdateCommand(repository, ['diff', '--name-only', '--no-renames', before, after, '--', 'package.json', 'package-lock.json']);
  if (changed.split(/\r?\n/).filter(Boolean).length > 0) return true;
  try {
    const pkg = JSON.parse(stripBom(await fs.readFile(path.join(repository, 'package.json'), 'utf8')));
    if (pkg?.dependencies && Object.keys(pkg.dependencies).length > 0) {
      try {
        await fs.access(path.join(repository, 'node_modules'));
      } catch {
        return true;
      }
    }
  } catch {}
  return false;
}
export async function appendUpdateLog(repository, message) {
  try {
    const logPath = path.join(repository, 'data', 'app-update.log');
    await fs.mkdir(path.dirname(logPath), { recursive: true });
    const line = `${new Date().toISOString()} ${String(message || '').replace(/[\r\n]+/g, ' ').trim()}\n`;
    let existing = '';
    try {
      existing = await fs.readFile(logPath, 'utf8');
    } catch {}
    const combined = existing + line;
    const maxBytes = 64 * 1024;
    if (Buffer.byteLength(combined, 'utf8') > maxBytes) {
      const trimmed = combined.slice(-Math.floor(maxBytes * 0.75));
      const nl = trimmed.indexOf('\n');
      await fs.writeFile(logPath, nl >= 0 ? trimmed.slice(nl + 1) : trimmed, 'utf8');
    } else {
      await fs.appendFile(logPath, line, 'utf8');
    }
  } catch {}
}
// Unrelated local edits and extra files survive a fast-forward; only overlapping paths block it.
async function overwrittenLocalFiles(repository,incomingRef) {
  const list=async args=>(await gitUpdateCommand(repository,args)).split(/\r?\n/).filter(Boolean);
  const incoming=new Set(await list(['diff','--name-only','--no-renames','HEAD',incomingRef]));
  if(!incoming.size)return [];
  const local=[
    ...await list(['diff','--name-only','--no-renames','HEAD']),
    ...await list(['ls-files','--others','--exclude-standard']),
  ];
  return local.filter(file=>incoming.has(file));
}
export async function inspectUpdate(repository,{fetch=false,source=UPDATE_SOURCE}={}) {
  const branch=await gitUpdateCommand(repository,['branch','--show-current']);
  const current=await gitUpdateCommand(repository,['rev-parse','HEAD']);
  if(branch!=='main')throw new UpdateError('Chỉ cập nhật trực tiếp khi thư mục đang ở nhánh main.');
  if(fetch)await gitUpdateCommand(repository,['fetch','--no-tags',source,`main:${updateRef}`]);
  let latest;
  try{latest=await gitUpdateCommand(repository,['rev-parse',updateRef]);}
  catch{if(fetch)throw new UpdateError('Chưa xác định được bản mới. Hãy kiểm tra kết nối rồi thử lại.');return {current:current.slice(0,7),available:false,checked:false};}
  const mergeBase=await gitUpdateCommand(repository,['merge-base','HEAD',updateRef]);
  if(mergeBase!==current)throw new UpdateError('Nhánh main có commit riêng hoặc khác lịch sử. Cần cập nhật thủ công để giữ thay đổi.');
  const behind=Number(await gitUpdateCommand(repository,['rev-list','--count',`HEAD..${updateRef}`]));
  const blocked=await overwrittenLocalFiles(repository,updateRef);
  if(blocked.length)throw new UpdateError(`Bản mới sẽ ghi đè file bạn đã sửa: ${blocked.slice(0,5).join(', ')}. Hãy lưu/commit các file này trước.`);
  return{current:current.slice(0,7),latest:latest.slice(0,7),target:latest,available:current!==latest,behind,checked:true};
}
export async function applyFastForward(repository,target,{source=UPDATE_SOURCE}={}) {
  if(!/^[a-f0-9]{40}$/.test(target||''))throw new UpdateError('Mã bản cập nhật không hợp lệ.');
  const check=await inspectUpdate(repository,{fetch:true,source});
  if(check.target!==target)throw new UpdateError('Bản mới đã thay đổi. Hãy kiểm tra cập nhật lại trước khi cài.');
  if(!check.available)return false;
  const before=await gitUpdateCommand(repository,['rev-parse','HEAD']);
  await gitUpdateCommand(repository,['merge','--ff-only',target]);
  const depsChanged=await hasDependencyChanges(repository,before,target);
  return {updated:true,before,after:target,depsChanged};
}
export function updateStatePath(repository){return path.join(repository,'data','app-update.json');}
export async function writeUpdateState(repository,state){
  const filename=updateStatePath(repository);
  const temporary=filename+'.tmp';
  const payload=JSON.stringify({...state,at:Date.now()});
  await fs.mkdir(path.dirname(filename),{recursive:true});
  await fs.writeFile(temporary,payload);
  for(let attempt=0;attempt<5;attempt++){
    try{await fs.rename(temporary,filename);return;}
    catch(error){
      if(!['EPERM','EBUSY','EACCES'].includes(error?.code)||attempt===4)break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  }
  await fs.writeFile(filename,payload);
  await fs.rm(temporary,{force:true}).catch(()=>{});
}
export async function readUpdateState(repository){try{return JSON.parse(stripBom(await fs.readFile(updateStatePath(repository),'utf8')));}catch{return {phase:'idle'};}}
export function launchUpdateWorker(repository,target,viewerPort){
  const child=spawn(process.execPath,[path.join(repository,'update-worker.mjs'),target,String(viewerPort)],{cwd:repository,detached:true,windowsHide:true,stdio:'ignore'});
  child.unref();return child;
}
