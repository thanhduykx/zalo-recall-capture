// Runs separately so capture can restart after a checked fast-forward update.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {applyFastForward,writeUpdateState} from './app-update.mjs';
const execute=promisify(execFile);
const repository=path.dirname(fileURLToPath(import.meta.url));
const [target,portText]=process.argv.slice(2);
const port=Number(portText);
const state=(phase,message)=>writeUpdateState(repository,{phase,message,target:target?.slice(0,7)});
try {
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('invalid port');
  const configuration=JSON.parse(await fs.readFile(path.join(repository,'data','desktop-settings.json'),'utf8'));
  if(!configuration.zaloExe||Number(configuration.viewerPort)!==port)throw new Error('configuration mismatch');
  await state('installing','Đang cập nhật mã chương trình…');
  await applyFastForward(repository,target);
  const npm=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
  await fs.access(npm);
  await state('installing','Đang kiểm tra thư viện…');
  await execute(process.execPath,[npm,'install','--omit=dev','--ignore-scripts','--no-audit','--no-fund'],{cwd:repository,windowsHide:true,timeout:180000,maxBuffer:1024*1024});
  await execute(process.execPath,['--check',path.join(repository,'capture-agent.mjs')],{windowsHide:true,timeout:10000});
  await state('restarting','Đang mở lại kết nối Zalo. Cửa sổ app sẽ tự tải lại…');
  const powershell=path.join(process.env.WINDIR,'System32','WindowsPowerShell','v1.0','powershell.exe');
  await execute(powershell,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(repository,'start.ps1'),'-Transport','Pipe','-ZaloExe',configuration.zaloExe,'-ViewerPort',String(port),'-Background'],{cwd:repository,windowsHide:true,timeout:90000,maxBuffer:1024*1024});
  for(let attempt=0;attempt<60;attempt++) {
    try{const stats=await fetch(`http://127.0.0.1:${port}/api/stats`,{signal:AbortSignal.timeout(1500)}).then(response=>response.json());if(stats.repository===repository&&stats.connection?.state==='connected'){await state('complete','Đã cập nhật.');process.exit(0);}}catch{}
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  throw new Error('restart timeout');
}catch(error){await state('error',error.name==='UpdateError'?error.message:'Chưa hoàn tất cập nhật. Dữ liệu trong data/ được giữ lại. Kiểm tra mạng/thư viện rồi mở lại bằng shortcut Zalo Recall.');process.exitCode=1;}
