const { runSiteAudit } = require('../lib/site-audit');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const url = req.method === 'POST' ? req.body?.url : req.query?.url;
    const competitor = req.method === 'POST' ? req.body?.competitor : req.query?.competitor;
    if (!url || !String(url).trim()) {
      return res.status(400).json({ error: 'URL is required.' });
    }
    const result = await runSiteAudit(url, competitor);
    return res.status(200).json(result);
  } catch (err) {
    const code = err.statusCode || 500;
    return res.status(code).json({ error: err.message || 'Audit failed.' });
  }
};
