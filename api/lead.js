module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const body = req.body || {};
  const { name, contact, email, phone, website, score, consent, hp } = body;

  if (hp && String(hp).trim() !== '') {
    return res.status(200).json({ success: true, message: 'Lead received.' });
  }

  const cleanName = String(name || '').trim();
  const cleanContact = String(contact || email || phone || '').trim();
  if (!cleanName || !cleanContact) {
    return res.status(400).json({ error: 'Please provide your name and email or WhatsApp number.' });
  }
  if (consent === false) {
    return res.status(400).json({ error: 'Consent is required.' });
  }

  return res.status(200).json({
    success: true,
    message: 'Lead successfully captured.',
    received: {
      name: cleanName.slice(0, 120),
      contact: cleanContact.slice(0, 160),
      website: String(website || '').slice(0, 240),
      score: score != null ? String(score).slice(0, 40) : '',
    },
  });
};
