// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const rawPort = process.env.OFFLINE_VIEWER_PORT ?? '1468'
if (!/^\d{1,5}$/.test(rawPort) || Number(rawPort) < 1024 || Number(rawPort) > 65535) {
  throw new Error('OFFLINE_VIEWER_PORT must be between 1024 and 65535')
}
const port = Number(rawPort)
const address = `127.0.0.1:${port}`
const types = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'text/css; charset=utf-8'],
  ...['app', 'parser', 'query', 'sample'].map(name => [`/${name}.mjs`, 'text/javascript; charset=utf-8']),
])
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.headers.host !== address) { res.writeHead(403).end(); return }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return }
  const name = req.url === '/' ? '/index.html' : req.url
  const type = types.get(name)
  if (!type) { res.writeHead(404).end(); return }
  try {
    const body = await readFile(new URL('.' + name, import.meta.url))
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch {
    res.writeHead(503).end()
  }
})
server.listen(port, '127.0.0.1', () => console.log(`Offline viewer: http://${address}`))
