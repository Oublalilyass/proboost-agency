const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = fs.existsSync(path.join(__dirname, 'index.html')) ? __dirname : process.cwd();

app.disable('x-powered-by');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.xml', '.txt', '.svg']);
const cache = new Map();

function resolveSafeFile(reqPath) {
  let cleanPath = decodeURIComponent(reqPath.split('?')[0]);
  if (cleanPath === '/' || cleanPath === '') {
    cleanPath = '/index.html';
  } else if (cleanPath.endsWith('/')) {
    cleanPath += 'index.html';
  }

  const candidate = path.resolve(ROOT, '.' + cleanPath);
  if (candidate !== ROOT && !candidate.startsWith(ROOT + path.sep)) {
    return null;
  }

  try {
    const st = fs.statSync(candidate);
    if (st.isFile()) return { filePath: candidate, stat: st, redirectDir: false };
    if (st.isDirectory()) {
      const idx = path.join(candidate, 'index.html');
      const idxSt = fs.statSync(idx);
      if (idxSt.isFile()) return { filePath: idx, stat: idxSt, redirectDir: !reqPath.endsWith('/') };
    }
  } catch (_) {}

  if (!path.extname(candidate)) {
    const htmlCandidate = candidate + '.html';
    try {
      const st = fs.statSync(htmlCandidate);
      if (st.isFile()) return { filePath: htmlCandidate, stat: st, redirectDir: false };
    } catch (_) {}
  }

  return null;
}

function getEncoded(filePath, mtimeMs, encoding) {
  const key = `${filePath}:${mtimeMs}:${encoding}`;
  if (cache.has(key)) return cache.get(key);
  const raw = fs.readFileSync(filePath);
  let buf = raw;
  if (encoding === 'br') {
    buf = zlib.brotliCompressSync(raw, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
    });
  } else if (encoding === 'gzip') {
    buf = zlib.gzipSync(raw, { level: 6 });
  }
  if (cache.size > 400) cache.clear();
  cache.set(key, buf);
  return buf;
}

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const resolved = resolveSafeFile(req.path);
  if (!resolved) return next();

  if (resolved.redirectDir) {
    const qIdx = req.originalUrl.indexOf('?');
    const qs = qIdx !== -1 ? req.originalUrl.slice(qIdx) : '';
    return res.redirect(301, req.path + '/' + qs);
  }

  const { filePath, stat } = resolved;
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

  res.setHeader('Content-Type', mime);
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', stat.mtime.toUTCString());
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (filePath.includes(path.sep + 'img' + path.sep) || ext === '.woff2') {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (ext === '.html') {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (ext === '.xml' || ext === '.txt') {
    res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }

  if (req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }

  if (COMPRESSIBLE.has(ext) && stat.size <= 2 * 1024 * 1024) {
    res.setHeader('Vary', 'Accept-Encoding');
    const ae = String(req.headers['accept-encoding'] || '');
    const encoding = ae.includes('br') ? 'br' : ae.includes('gzip') ? 'gzip' : 'identity';
    const body = getEncoded(filePath, stat.mtimeMs, encoding);
    if (encoding !== 'identity') res.setHeader('Content-Encoding', encoding);
    res.setHeader('Content-Length', body.length);
    return req.method === 'HEAD' ? res.status(200).end() : res.status(200).send(body);
  }

  res.setHeader('Content-Length', stat.size);
  if (req.method === 'HEAD') return res.status(200).end();
  return fs.createReadStream(filePath).pipe(res);
});

app.use(express.static(ROOT, { extensions: ['html'] }));

module.exports = app;

if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`Static server listening at http://${HOST}:${PORT}`);
  });
}
