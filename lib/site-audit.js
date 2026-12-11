const dns = require('dns').promises;
const net = require('net');

const TIMEOUT_MS = 12000;
const PSI_TIMEOUT_MS = 14000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const USER_AGENT = 'ProBoostSEOAnalyzer/1.0 (+https://proboostagency.com)';

function isPrivateOrReservedIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip) {
  if (!ip) return true;
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  const ver = net.isIP(clean);
  if (ver === 4) return isPrivateOrReservedIpv4(clean);
  if (ver === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) {
      return isPrivateOrReservedIpv4(clean.slice(7));
    }
    const firstHextet = parseInt(clean.split(':')[0] || '0', 16);
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8
    return false;
  }
  return true;
}

async function assertPublicHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    const err = new Error('Access to internal or private network addresses is forbidden.');
    err.statusCode = 403;
    throw err;
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      const err = new Error('Access to internal or private network addresses is forbidden.');
      err.statusCode = 403;
      throw err;
    }
    return;
  }
  let records;
  try {
    records = await dns.lookup(host, { all: true });
  } catch (_) {
    const err = new Error('Could not resolve domain name.');
    err.statusCode = 400;
    throw err;
  }
  if (!records || !records.length) {
    const err = new Error('Could not resolve domain name.');
    err.statusCode = 400;
    throw err;
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      const err = new Error('Access to internal or private network addresses is forbidden.');
      err.statusCode = 403;
      throw err;
    }
  }
}

async function safeFetch(targetUrl, options = {}, maxRedirects = 4) {
  let current = targetUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(current);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      const err = new Error('Only HTTP and HTTPS protocols are allowed.');
      err.statusCode = 400;
      throw err;
    }
    await assertPublicHost(parsed.hostname);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || TIMEOUT_MS);
    let res;
    try {
      res = await fetch(current, {
        method: options.method || 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: options.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      if (hop === maxRedirects) {
        throw new Error('Too many redirects.');
      }
      current = new URL(res.headers.get('location'), current).toString();
      continue;
    }
    return { response: res, finalUrl: current };
  }
  throw new Error('Redirect resolution failed.');
}

function normalizeUrl(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u) {
    const err = new Error('URL is required.');
    err.statusCode = 400;
    throw err;
  }
  if (!/^https?:\/\//i.test(u)) {
    u = 'https://' + u;
  }
  let parsed;
  try {
    parsed = new URL(u);
  } catch (_) {
    const err = new Error('Invalid URL provided.');
    err.statusCode = 400;
    throw err;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const err = new Error('Only HTTP and HTTPS protocols are allowed.');
    err.statusCode = 400;
    throw err;
  }
  return parsed.toString();
}

function stripTags(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function analyzeHtmlAndHeaders(finalUrl, statusCode, headers, htmlText, robotsOk, sitemapOk) {
  const html = (htmlText || '').slice(0, MAX_HTML_BYTES);
  const parsedFinal = new URL(finalUrl);

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? stripTags(titleMatch[1]) : '';
  const titleLength = titleText.length;
  const titleOk = titleLength >= 10 && titleLength <= 70;

  let descText = '';
  const metaMatches = html.match(/<meta\b[^>]*>/gi) || [];
  let ogCount = 0;
  let hasViewport = false;
  for (const tag of metaMatches) {
    const nameMatch = tag.match(/\bname\s*=\s*["']([^"']+)["']/i);
    const propMatch = tag.match(/\bproperty\s*=\s*["']([^"']+)["']/i);
    const contentMatch = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i);
    const name = (nameMatch ? nameMatch[1] : '').toLowerCase();
    const prop = (propMatch ? propMatch[1] : '').toLowerCase();
    const content = contentMatch ? contentMatch[1].trim() : '';

    if ((name === 'description' || prop === 'og:description') && !descText && content) {
      descText = content;
    }
    if (prop.startsWith('og:') && content) ogCount++;
    if (name === 'viewport' && content) hasViewport = true;
  }
  const metaDescriptionLength = descText.length;
  const metaDescriptionOk = metaDescriptionLength >= 50 && metaDescriptionLength <= 170;

  const h1Count = (html.match(/<h1\b[^>]*>/gi) || []).length;
  const h2Count = (html.match(/<h2\b[^>]*>/gi) || []).length;
  const canonicalOk = /<link\b[^>]*\brel\s*=\s*["'][^"']*\bcanonical\b[^"']*["'][^>]*>/i.test(html);
  const jsonLdOk = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>/i.test(html);

  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  let imageAltMissing = 0;
  for (const img of imgTags) {
    const altMatch = img.match(/\balt\s*=\s*["']([^"']*)["']/i);
    if (!altMatch || altMatch[1].trim() === '') {
      imageAltMissing++;
    }
  }

  const lower = html.toLowerCase();
  const hasPhone = /(tel:\s*[\+\d]|\+212|\+33|\+34|0[5-7]\d{8})/i.test(html);
  const hasWhatsapp = lower.includes('wa.me/') || lower.includes('api.whatsapp.com') || lower.includes('whatsapp');
  const hasContactForm = /<form\b/i.test(html) || lower.includes('contact');
  const hasBooking = /\b(r[ée]server|booking|book now|book direct|reservation|r[ée]servation|check availability|disponibilit[ée])\b/i.test(html);

  const securityHeaders = {
    'x-content-type-options': Boolean(headers.get('x-content-type-options')),
    'strict-transport-security': Boolean(headers.get('strict-transport-security')),
    'content-security-policy': Boolean(headers.get('content-security-policy')),
    'x-frame-options': Boolean(headers.get('x-frame-options')),
  };

  return {
    reachable: statusCode > 0 && statusCode < 400 && html.length > 0,
    statusCode,
    https: parsedFinal.protocol === 'https:',
    hasViewport,
    title: titleOk,
    titleLength,
    titleText,
    metaDescription: metaDescriptionOk,
    metaDescriptionLength,
    h1Count,
    h2Count,
    canonical: canonicalOk,
    robotsTxt: Boolean(robotsOk),
    sitemap: Boolean(sitemapOk),
    jsonLd: jsonLdOk,
    openGraph: ogCount >= 3,
    imageAltMissing,
    totalImages: imgTags.length,
    htmlKb: Math.round(Buffer.byteLength(html, 'utf8') / 1024),
    securityHeaders,
    hasPhone,
    hasWhatsapp,
    hasContactForm,
    hasBooking,
  };
}

async function fetchPsi(url, strategy) {
  const apiKey = process.env.PSI_API_KEY || '';
  let psiUrl =
    `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}` +
    `&strategy=${strategy}&category=performance&category=seo&category=accessibility&category=best-practices`;
  if (apiKey) psiUrl += `&key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PSI_TIMEOUT_MS);
  try {
    const r = await fetch(psiUrl, { signal: controller.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function auditSingleSite(rawUrl) {
  const normalized = normalizeUrl(rawUrl);
  const parsed = new URL(normalized);
  const baseOrigin = `${parsed.protocol}//${parsed.host}`;

  let html = '';
  let statusCode = 0;
  let finalUrl = normalized;
  let headers = new Headers();

  const htmlPromise = (async () => {
    try {
      const { response, finalUrl: fUrl } = await safeFetch(normalized, { timeoutMs: TIMEOUT_MS });
      statusCode = response.status;
      finalUrl = fUrl;
      headers = response.headers;
      if (response.ok) {
        const text = await response.text();
        html = text.slice(0, MAX_HTML_BYTES);
      }
    } catch (err) {
      if (err.statusCode === 403 || err.statusCode === 400) throw err;
    }
  })();

  const robotsPromise = (async () => {
    try {
      const { response } = await safeFetch(`${baseOrigin}/robots.txt`, { method: 'GET', timeoutMs: 5000 });
      return response.status === 200;
    } catch (_) {
      return false;
    }
  })();

  const sitemapPromise = (async () => {
    try {
      const { response } = await safeFetch(`${baseOrigin}/sitemap.xml`, { method: 'GET', timeoutMs: 5000 });
      return response.status === 200;
    } catch (_) {
      return false;
    }
  })();

  const psiMobilePromise = fetchPsi(normalized, 'mobile');
  const psiDesktopPromise = fetchPsi(normalized, 'desktop');

  const [, robotsOk, sitemapOk, psiMobile, psiDesktop] = await Promise.all([
    htmlPromise,
    robotsPromise,
    sitemapPromise,
    psiMobilePromise,
    psiDesktopPromise,
  ]);

  const checks = analyzeHtmlAndHeaders(finalUrl, statusCode, headers, html, robotsOk, sitemapOk);

  const parsePsi = (data) => {
    const cats = data?.lighthouseResult?.categories;
    if (!cats) return { performance: null, seo: null, accessibility: null, bestPractices: null };
    const toPct = (v) => (v?.score != null ? Math.round(v.score * 100) : null);
    return {
      performance: toPct(cats.performance),
      seo: toPct(cats.seo),
      accessibility: toPct(cats.accessibility),
      bestPractices: toPct(cats['best-practices']),
    };
  };

  const psi = {
    mobile: parsePsi(psiMobile),
    desktop: parsePsi(psiDesktop),
  };

  // Fallback heuristics when PSI skips/rate-limits so scores stay accurate & deterministic
  const fallbackPerf = checks.reachable
    ? Math.max(45, Math.min(92, (checks.https ? 78 : 58) - (checks.htmlKb > 500 ? 15 : checks.htmlKb > 250 ? 6 : 0)))
    : null;

  const speedSamples = [];
  if (psi.mobile.performance !== null) speedSamples.push(psi.mobile.performance);
  if (psi.desktop.performance !== null) speedSamples.push(psi.desktop.performance);
  const speed = speedSamples.length
    ? Math.round(speedSamples.reduce((a, b) => a + b, 0) / speedSamples.length)
    : fallbackPerf;

  const seoSamples = [];
  if (psi.mobile.seo !== null) seoSamples.push(psi.mobile.seo);
  seoSamples.push(checks.title ? 92 : 35);
  seoSamples.push(checks.metaDescription ? 90 : 35);
  seoSamples.push(checks.canonical ? 100 : 35);
  seoSamples.push(checks.robotsTxt ? 100 : 40);
  seoSamples.push(checks.sitemap ? 100 : 40);
  const seo = Math.round(seoSamples.reduce((a, b) => a + b, 0) / seoSamples.length);

  const mobileSamples = [];
  if (psi.mobile.performance !== null) mobileSamples.push(psi.mobile.performance);
  mobileSamples.push(checks.hasViewport ? 95 : 25);
  mobileSamples.push(checks.https ? 100 : 20);
  const mobile = Math.round(mobileSamples.reduce((a, b) => a + b, 0) / mobileSamples.length);

  let secCount = 0;
  if (checks.https) secCount++;
  if (checks.securityHeaders['x-content-type-options']) secCount++;
  if (checks.securityHeaders['strict-transport-security']) secCount++;
  if (checks.securityHeaders['content-security-policy']) secCount++;
  if (checks.securityHeaders['x-frame-options']) secCount++;
  const security = Math.round((secCount / 5) * 100);

  let navCount = 0;
  if (checks.sitemap) navCount++;
  if (checks.jsonLd) navCount++;
  if (checks.hasBooking) navCount++;
  if (checks.hasWhatsapp || checks.hasPhone) navCount++;
  if (checks.canonical) navCount++;
  const navigation = Math.round((navCount / 5) * 100);

  let contentCount = 0;
  if (checks.h1Count === 1) contentCount++;
  else if (checks.h1Count > 1) contentCount += 0.5;
  if (checks.h2Count > 0) contentCount++;
  if (checks.metaDescription) contentCount++;
  if (checks.openGraph) contentCount++;
  if (checks.totalImages === 0 || checks.imageAltMissing / checks.totalImages < 0.2) contentCount++;
  const content = Math.round((contentCount / 5) * 100);

  const available = [speed, seo, mobile, security, navigation, content].filter((v) => typeof v === 'number');
  const globalScore = available.length ? Math.round(available.reduce((a, b) => a + b, 0) / available.length) : 0;

  return {
    success: true,
    url: finalUrl,
    globalScore,
    categories: { speed, seo, mobile, security, navigation, content },
    checks,
    psi,
  };
}

async function runSiteAudit(rawUrl, competitorUrl) {
  const mainResult = await auditSingleSite(rawUrl);
  if (competitorUrl && String(competitorUrl).trim()) {
    try {
      const compResult = await auditSingleSite(competitorUrl);
      mainResult.competitor = {
        url: compResult.url,
        globalScore: compResult.globalScore,
        categories: compResult.categories,
      };
    } catch (_) {
      mainResult.competitor = null;
    }
  }
  return mainResult;
}

module.exports = { runSiteAudit, safeFetch, assertPublicHost, normalizeUrl };
