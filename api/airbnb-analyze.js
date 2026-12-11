const { analyzeAirbnbUrl } = require('../lib/airbnb-analyzer');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const url = req.method === 'POST' ? body.url : req.query.url;
    const cityKey = (req.method === 'POST' ? body.cityKey : req.query.cityKey) || 'marrakech';

    const result = await analyzeAirbnbUrl(url, cityKey);
    if (!result.ok) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erreur lors de la vérification Airbnb.' });
  }
};
