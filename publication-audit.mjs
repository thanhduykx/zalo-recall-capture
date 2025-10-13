// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const rules=[
  ['private-key',/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/g],
  ['github-access-token',/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ['service-api-key',/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/g],
  ['aws-access-id',/\bAKIA[0-9A-Z]{16}\b/g],
  ['personal-windows-path',/[A-Za-z]:[\\/]+Users[\\/]+(?!Public[\\/]|Default[\\/]|<)[A-Za-z0-9_.~-]+[\\/]+/gi],
];
export function publicationFindings(filename,source) {
  const findings=[];
  const normalized=filename.replaceAll('\\','/');
  const publicDataPaths=new Set(['data/.gitkeep','data/media/.gitkeep','data/_pngcache/.gitkeep','data/messages.example.jsonl','data/recalls.example.jsonl']);
  if (/^data\//.test(normalized) && !publicDataPaths.has(normalized)) findings.push({rule:'runtime-data-file'});
  if ((/(?:^|\/)(?:\.env(?:\.[^/]+)?|desktop-settings\.json|storage-key)$|\.(?:pem|key|p12|pfx|cer|crt|log)$/i.test(normalized)) && !normalized.endsWith('.env.example')) findings.push({rule:'private-or-runtime-file'});
  for(const [rule,pattern] of rules) {
    pattern.lastIndex=0;
    for(const match of source.matchAll(pattern)) findings.push({rule,line:source.slice(0,match.index).split('\n').length});
  }
  return findings;
}
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:20*1024*1024});
export function auditPublication({history=false}={}) {
  const findings=[];let scanned=0;
  if(history) {
    const objects=git('rev-list','--objects','--all').trim().split('\n').map(line=>{const separator=line.indexOf(' ');return {id:line.slice(0,separator),name:line.slice(separator+1)};}).filter(item=>/\.(?:mjs|js|py|ps1|md|json|jsonl|txt|ya?ml|pem|key|pfx|p12|cer|crt|log)$|(?:^|\/)\.env(?:\.local)?$/i.test(item.name));
    for(const {id,name} of objects) {
      const source=git('cat-file','blob',id);scanned++;
      for(const finding of publicationFindings(name,source))findings.push({file:name,object:id.slice(0,12),...finding});
    }
  } else {
    for(const filename of git('ls-files','-z').split('\0').filter(Boolean)) {
      const bytes=fs.readFileSync(filename);scanned++;
      const source=bytes.includes(0)?'':bytes.toString('utf8');
      for(const finding of publicationFindings(filename,source)) findings.push({file:filename,...finding});
    }
  }
  return {scope:history?'reachable-git-history':'tracked-files',scanned,findings};
}
if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]) {
  const result=auditPublication({history:process.argv.includes('--history')});
  console.log(JSON.stringify(result,null,2)); // Findings contain locations and rule names, never matched values.
  if(result.findings.length)process.exitCode=1;
}
