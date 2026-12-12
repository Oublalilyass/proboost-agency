const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { analyzeAirbnbUrl } = require('./lib/airbnb-analyzer');
const { createGuidebook } = require('./lib/guidebook-generator');
const auditHandler = require('./api/audit');
const leadHandler = require('./api/lead');
const extractHandler = require('./api/extract');
const generateListingHandler = require('./api/generate-listing');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT = fs.existsSync(path.join(__dirname, 'index.html')) ? __dirname : process.cwd();

app.disable('x-powered-by');

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.all('/audit.php', auditHandler);
app.all('/api/audit', auditHandler);

app.all('/lead.php', leadHandler);
app.all('/api/lead', leadHandler);

app.all('/api/extract', extractHandler);
app.all('/api/generate-listing', generateListingHandler);

app.all('/api/airbnb-analyze', async (req, res) => {
  try {
    const url = req.method === 'POST' ? req.body?.url : req.query?.url;
    const cityKey = (req.method === 'POST' ? req.body?.cityKey : req.query?.cityKey) || 'marrakech';
    const result = await analyzeAirbnbUrl(url, cityKey);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erreur lors de la vérification Airbnb.' });
  }
});

app.all('/api/generate-guidebook', async (req, res) => {
  try {
    const payload = req.method === 'POST' ? (req.body || {}) : (req.query || {});
    const result = await createGuidebook(payload);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erreur lors de la génération du livret.' });
  }
});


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

const REDIRECTS = [
  [/^\/en$/, '/en/'],
  [/^\/agence-web-marrakech(\.html)?$/, 'https://proboostagency.com/'],
  [/^\/creation-site-web-maroc(\/|\.html)?$/, '/website-creation-morocco.html'],
  [/^\/website-creation-morocco\/$/, '/website-creation-morocco.html'],
  [/^\/creation-site-web-marrakech(\/|\.html)?$/, '/web-design-marrakech.html'],
  [/^\/website-creation-marrakech(\/|\.html)?$/, '/en/web-design-marrakech.html'],
  [/^\/blog\/creation-site-web-marrakech$/, '/Creation-site-web-marrakech.html'],
  [/^\/blog-creation-site-web-marrakech(\.html)?$/, '/Création-Site-Web-Marrakech.html'],
  [/^\/creation-site-web-marrakech-referencement-naturel-seo(\.html)?$/, '/marrakech-website-seo.html'],
  [/^\/seo-tourism-morocco(\.html)?$/, '/seo-tourisme-maroc.html'],
  [/^\/calculateur-airbnb-maroc(\.html)?$/, '/Airbnb-calculateur-maroc.html'],
  [/^\/airbnb-revenue-calculator-marrakech(\.html)?$/, '/Airbnb-calculator-marrakech.html'],
  [/^\/marrakech-airbnb-benchmark(\.html)?$/, '/Marrakech-Airbnb-benchmark.html'],
  [/^\/digital-marketing-agency-marrakech(\.html)?$/, '/Digital-marketing-agency-marrakech.html'],
  [/^\/local-seo-marrakech-checklist(\.html)?$/, '/Local-seo-marrakech-checklist.html'],
  [/^\/direct-booking-savings-calculator(\.html)?$/, '/Direct-booking-savings-calculator.html'],
  [/^\/personal-branding-marrakech(\.html)?$/, '/Personal-Branding-Marrakech.html'],
  [/^\/social-media-management-marrakech(\.html)?$/, '/Social-media-management-marrakech.html'],
  [/^\/prix-community-management-maroc(\.html)?$/, '/Prix-community-management-maroc.html'],
];

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const qIdx = req.originalUrl.indexOf('?');
  const qs = qIdx !== -1 ? req.originalUrl.slice(qIdx) : '';
  for (const [pattern, target] of REDIRECTS) {
    if (pattern.test(req.path)) {
      return res.redirect(301, encodeURI(target) + qs);
    }
  }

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
