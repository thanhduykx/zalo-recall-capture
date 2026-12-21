// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import fs from 'node:fs';
export function boundedInteger(value, fallback, maximum) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) return fallback;
  return Math.min(number,maximum);
}
export function protectLocalHandler(handler,{postPaths=[],postTypes={},allowCrossSiteGet=()=>false}={}) {
  return async (request,response) => {
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('Referrer-Policy','no-referrer');
    response.setHeader('X-Frame-Options','DENY');
    response.setHeader('Cache-Control','no-store');
    const reject=(code,text)=>{response.writeHead(code,{'content-type':'text/plain; charset=utf-8'});response.end(text);};
    try {
      const port=request.socket.localPort;
      const allowed=new Set([`127.0.0.1:${port}`,`localhost:${port}`]);
      const crossSiteGet=request.method==='GET'&&allowCrossSiteGet(request);
      if (!allowed.has(request.headers.host?.toLowerCase())) return reject(403,'Local access only');
      if (request.headers.origin && !allowed.has(new URL(request.headers.origin).host.toLowerCase())) {
        const origin=new URL(request.headers.origin);
        if(!crossSiteGet||origin.protocol!=='https:'||!['zalo.me','zaloapp.com','zadn.vn','zdn.vn'].some(domain=>origin.hostname===domain||origin.hostname.endsWith('.'+domain))) return reject(403,'Local access only');
      }
      if (request.headers.origin && !crossSiteGet && new URL(request.headers.origin).protocol !== 'http:') return reject(403,'Local access only');
      if (request.headers['sec-fetch-site'] === 'cross-site' && !crossSiteGet) return reject(403,'Local access only');
      if (!['GET','HEAD'].includes(request.method)) {
        if(request.method!=='POST'||!postPaths.includes(request.url))return reject(405,'Method not allowed');
        const mime = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if(!request.headers.origin || mime!==(postTypes[request.url] || 'application/json'))return reject(403,'Same-origin request with the expected content type required');
      }
      if (!request.url?.startsWith('/') || request.url.startsWith('//')) return reject(400,'Invalid request');
      decodeURIComponent(request.url); // Reject malformed escapes before routing.
      await handler(request,response);
    } catch(error) {
      if(response.headersSent) response.destroy();
      else reject(error instanceof URIError || error instanceof TypeError || error instanceof SyntaxError ? 400 : 500,'Request could not be processed');
    }
  };
}
export function streamLocalFile(filename,response) {
  const stream=fs.createReadStream(filename);
  stream.on('error',()=>{if(response.headersSent)response.destroy();else{response.writeHead(404);response.end('File unavailable');}});
  response.on('close',()=>stream.destroy());
  stream.pipe(response);
}
