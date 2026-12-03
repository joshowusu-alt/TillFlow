/* Test-only TLS terminator. Binds exclusively to loopback, forwards only to
 * the isolated Next.js test server. Never use this for deployment. */
const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const certDir = process.argv[2];
if (!certDir || !path.isAbsolute(certDir)) throw new Error('Local TLS test certificate directory required');
const server = https.createServer({
  key: fs.readFileSync(path.join(certDir, 'key.pem')),
  cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
}, (request, response) => {
  const upstream = http.request({
    hostname: '127.0.0.1',
    port: 6201,
    method: request.method,
    path: request.url,
    headers: {
      ...request.headers,
      // next start reports its own bound host:port (127.0.0.1:6201) as request.nextUrl.host,
      // so the app's CSRF origin check rejects browser Origin/Referer 127.0.0.1:6200 (403).
      // Present the upstream origin to the app; the browser still talks TLS on 6200.
      ...(request.headers.origin && request.headers.origin !== 'null' ? { origin: request.headers.origin.replace('https://127.0.0.1:6200', 'http://127.0.0.1:6201') } : {}),
      ...(request.headers.referer ? { referer: request.headers.referer.replace('https://127.0.0.1:6200', 'http://127.0.0.1:6201') } : {}),
      host: '127.0.0.1:6200',
      'x-forwarded-host': '127.0.0.1:6200',
      'x-forwarded-proto': 'https',
      'x-forwarded-port': '6200',
    },
  }, incoming => {
    response.writeHead(incoming.statusCode, incoming.headers);
    incoming.pipe(response);
  });
  upstream.on('error', error => {
    console.error('Local TLS test upstream failed:', error.message);
    if (!response.headersSent) response.writeHead(502);
    response.end();
  });
  request.pipe(upstream);
});
server.listen(6200, '127.0.0.1', () => console.log('Local cash-browser TLS origin ready'));
