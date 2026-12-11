const { safeFetch } = require('../lib/site-audit');

function decodeHtml(str) {
  return String(str || '')
    .replace(/\\u002F/gi, '/')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function getMeta(html, attrName, attrVal) {
  const re = new RegExp(`<meta\\b[^>]*${attrName}\\s*=\\s*["']${attrVal}["'][^>]*>`, 'i');
  const tag = html.match(re);
  if (!tag) return '';
  const c = tag[0].match(/\bcontent\s*=\s*["']([^"']*)["']/i);
  return c ? decodeHtml(c[1].trim()) : '';
}

async function extractPinterest(rawUrl) {
  const { response, finalUrl } = await safeFetch(rawUrl, {
    timeoutMs: 12000,
    accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  });
  if (!response.ok) {
    throw new Error('Could not fetch Pinterest pin.');
  }
  const html = await response.text();
  const title = getMeta(html, 'property', 'og:title') || getMeta(html, 'name', 'title') || 'Pinterest Pin';
  const thumb = getMeta(html, 'property', 'og:image') || '';

  const variants = [];
  const seen = new Set();
  const addVariant = (quality, fmt, url) => {
    const clean = decodeHtml(url).replace(/\\+/g, '');
    if (!clean || !clean.startsWith('http') || seen.has(clean)) return;
    seen.add(clean);
    variants.push({ quality, fmt, url: clean });
  };

  const ogVideo = getMeta(html, 'property', 'og:video:secure_url') || getMeta(html, 'property', 'og:video');
  if (ogVideo) addVariant('HD Video', 'MP4', ogVideo);

  const mp4Matches = html.match(/https?:\/\/v1\.pinimg\.com\/videos\/[^"'\\<\s]+\.mp4/gi) || [];
  mp4Matches.forEach((u, i) => addVariant(i === 0 ? 'HD (720p+)' : `Video ${i + 1}`, 'MP4', u));

  const gifMatches = html.match(/https?:\/\/i\.pinimg\.com\/originals\/[^"'\\<\s]+\.gif/gi) || [];
  gifMatches.forEach((u) => addVariant('Original GIF', 'GIF', u));

  const origImgMatches = html.match(/https?:\/\/i\.pinimg\.com\/originals\/[^"'\\<\s]+\.(?:jpg|jpeg|png|webp)/gi) || [];
  origImgMatches.slice(0, 2).forEach((u) => addVariant('Original Image', u.split('.').pop().toUpperCase(), u));

  if (!variants.length && thumb) {
    const origFromThumb = thumb.replace(/\/\d+x\//, '/originals/');
    addVariant('Original Image', 'JPG', origFromThumb);
  }

  return { title, author: finalUrl.includes('pinterest') ? 'Pinterest' : '', thumbnail: thumb, variants };
}

async function extractFxTwitter(rawUrl) {
  const m = rawUrl.match(/\/([A-Za-z0-9_]+)\/status\/(\d+)/);
  if (!m) throw new Error('Invalid X/Twitter URL.');
  const r = await fetch(`https://api.fxtwitter.com/${m[1]}/status/${m[2]}`);
  if (!r.ok) throw new Error('Could not fetch X post.');
  const t = (await r.json()).tweet || {};
  const vids = (t.media && t.media.videos) || [];
  const seen = new Set();
  const variants = [];
  vids.forEach((v) => {
    let list = (v.variants || []).filter((x) => x.content_type === 'video/mp4' && x.url).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    if (!list.length && v.url) list = [{ url: v.url, h: Math.min(v.width || 0, v.height || 0) }];
    list.forEach((x) => {
      const mm = x.url.match(/\/(\d{3,4})x(\d{3,4})\//);
      const h = mm ? Math.min(+mm[1], +mm[2]) : (x.h || 0);
      const q = h ? `${h}p` : 'MP4';
      if (seen.has(q)) return;
      seen.add(q);
      variants.push({ quality: q, fmt: 'MP4', url: x.url });
    });
  });
  return {
    title: (t.text || '').slice(0, 120),
    author: t.author ? `@${t.author.screen_name}` : '',
    thumbnail: (vids[0] && vids[0].thumbnail_url) || '',
    variants,
  };
}

async function extractTikwm(rawUrl) {
  const r = await fetch(`https://www.tikwm.com/api/?hd=1&url=${encodeURIComponent(rawUrl)}`);
  if (!r.ok) throw new Error('Could not fetch TikTok video.');
  const j = await r.json();
  if (j.code !== 0 || !j.data) return { title: '', author: '', thumbnail: '', variants: [] };
  const d = j.data;
  const abs = (u) => (u ? (u.startsWith('/') ? `https://www.tikwm.com${u}` : u) : '');
  const mb = (b) => (b ? `${(b / 1048576).toFixed(1)} MB` : '');
  const variants = [];
  if (d.hdplay) variants.push({ quality: 'HD No Watermark', fmt: 'MP4', size: mb(d.hd_size), url: abs(d.hdplay) });
  if (d.play) variants.push({ quality: 'No Watermark', fmt: 'MP4', size: mb(d.size), url: abs(d.play) });
  if (d.wmplay) variants.push({ quality: 'Standard', fmt: 'MP4', size: mb(d.wm_size), url: abs(d.wmplay) });
  if (d.music) variants.push({ quality: 'Audio Only', fmt: 'MP3', audio: true, url: abs(d.music) });
  return {
    title: (d.title || '').slice(0, 120),
    author: d.author ? `@${d.author.unique_id || ''}` : '',
    thumbnail: abs(d.cover),
    variants,
  };
}

async function extractInstagram(rawUrl) {
  const { response } = await safeFetch(rawUrl, {
    timeoutMs: 12000,
    accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  });
  if (!response.ok) throw new Error('Could not fetch Instagram post.');
  const html = await response.text();
  const title = getMeta(html, 'property', 'og:title') || 'Instagram Reel';
  const thumbnail = getMeta(html, 'property', 'og:image') || '';
  const variants = [];
  const seen = new Set();
  const add = (quality, url) => {
    const clean = decodeHtml(url).replace(/\\+/g, '');
    if (!clean || !clean.startsWith('http') || seen.has(clean)) return;
    seen.add(clean);
    variants.push({ quality, fmt: 'MP4', url: clean });
  };

  const ogVid = getMeta(html, 'property', 'og:video:secure_url') || getMeta(html, 'property', 'og:video');
  if (ogVid) add('HD Video', ogVid);

  const jsonVid = html.match(/"video_url"\s*:\s*"([^"]+)"/g) || [];
  jsonVid.forEach((m, idx) => {
    const v = m.match(/"video_url"\s*:\s*"([^"]+)"/);
    if (v) add(idx === 0 ? 'HD (Original)' : `Video ${idx + 1}`, v[1]);
  });

  return { title, author: 'Instagram', thumbnail, variants };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  try {
    const rawUrl = String(req.body?.url || '').trim();
    if (!rawUrl) return res.status(400).json({ error: 'URL is required.' });

    let data;
    if (/pinterest\.|pin\.it\//i.test(rawUrl)) {
      data = await extractPinterest(rawUrl);
    } else if (/(x|twitter)\.com\//i.test(rawUrl)) {
      data = await extractFxTwitter(rawUrl);
    } else if (/tiktok\.com\//i.test(rawUrl)) {
      data = await extractTikwm(rawUrl);
    } else if (/instagram\.com\//i.test(rawUrl)) {
      data = await extractInstagram(rawUrl);
    } else {
      return res.status(400).json({ error: 'Unsupported platform URL.' });
    }

    return res.status(200).json(data);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || 'Extraction failed.' });
  }
};
