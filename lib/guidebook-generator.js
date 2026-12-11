/**
 * ProBoost Agency — AI-Powered Digital Welcome Guidebook Generator
 * Supports Airbnb & Booking.com URL extraction + Gemini API generation with rich city fallbacks
 * for Morocco (Marrakech, Casablanca, Agadir, Tanger), France (Paris, Nice, Lyon), and Spain (Barcelona, Madrid, Marbella).
 */

const { GoogleGenAI, Type } = require('@google/genai');

const GUIDEBOOK_CITIES = {
  marrakech: {
    country: 'MA',
    label: 'Marrakech',
    airport: 'Aéroport Marrakech-Ménara (RAK · 15–25 min)',
    emergency: 'Police : 19 · Pompiers/SAMU : 15 · SOS Médecins Marrakech : +212 524 40 40 40',
    transport: 'Petits taxis beiges en ville (compteur ou tarif convenu) · Careem / InDrive depuis Guéliz · Transfert privé recommandé pour la Médina.',
    food: [
      { name: 'Nomad / Le Jardin (Médina)', tip: 'Terrasse rooftop contemporaine marocaine, réservation conseillée le soir.' },
      { name: 'Plus61 ou La Famille (Guéliz / Médina)', tip: 'Cuisine fraîche de saison dans un cadre design et calme.' },
      { name: 'Café des Épices', tip: 'Idéal pour un thé à la menthe ou un déjeuner léger place Rahba Kedima.' },
    ],
    activities: [
      { name: 'Jardin Majorelle & Musée Yves Saint Laurent', tip: 'Réservez votre créneau en ligne dès le matin pour éviter la file.' },
      { name: 'Médersa Ben Youssef & Souks', tip: 'Visite matinale (9h–11h) puis balade jusqu’à Jemaa el-Fna au coucher du soleil.' },
      { name: 'Hammam traditionnel ou spa', tip: 'Profitez d’un gommage au savon noir et massage à l’huile d’argan.' },
    ],
  },
  casablanca: {
    country: 'MA',
    label: 'Casablanca',
    airport: 'Aéroport Mohammed V (CMN · train Al Bidaoui ou taxi 35–45 min)',
    emergency: 'Police : 19 · SAMU / Pompiers : 15',
    transport: 'Tramway Casa (T1/T2), petits taxis rouges en ville et gare Casa-Voyageurs pour le TGV Al Boraq vers Tanger/Rabat.',
    food: [
      { name: 'Rick’s Café ou La Sqala', tip: 'Ambiance emblématique près de la Médina et jardins andalous.' },
      { name: 'Quartier Gauthier / Racine', tip: 'Large choix de cafés, brunchs et tables gastronomiques à pied.' },
    ],
    activities: [
      { name: 'Mosquée Hassan II', tip: 'Visite guidée intérieure le matin, suivie d’une promenade sur la Corniche d’Ain Diab.' },
      { name: 'Quartier Habous & Art Déco', tip: 'Pâtisseries marocaines traditionnelles et architecture du centre-ville.' },
    ],
  },
  agadir: {
    country: 'MA',
    label: 'Agadir / Essaouira',
    airport: 'Aéroport Agadir-Al Massira (AGA · 30 min)',
    emergency: 'Police : 19 · SAMU / Pompiers : 15',
    transport: 'Taxis oranges en ville, navette aéroport et bus touristiques vers Taghazout / Tamraght.',
    food: [
      { name: 'Marina d’Agadir & Bord de mer', tip: 'Poissons grillés frais et cafés face à l’océan au coucher du soleil.' },
      { name: 'Souk El Had', tip: 'Fruits frais, épices, huile d’argan coopérative et artisanat local.' },
    ],
    activities: [
      { name: 'Téléphérique d’Agadir Oufella', tip: 'Vue panoramique sur toute la baie, idéal en fin d’après-midi.' },
      { name: 'Taghazout & Vallée du Paradis', tip: 'Spots de surf à 25 min ou excursion d’une demi-journée dans les gorges.' },
    ],
  },
  paris: {
    country: 'FR',
    label: 'Paris',
    airport: 'CDG / Orly (RER B / Orlyval / Métro ligne 14 · 35–50 min)',
    emergency: 'Urgences européennes : 112 · SAMU : 15 · Police : 17',
    transport: 'Métro & RER via carte Navigo Easy ou titre dématérialisé sur smartphone (Bonjour RATP).',
    food: [
      { name: 'Bistrot & Boulangerie de quartier', tip: 'Demandez une tradition bien cuite le matin et réservez les tables de quartier avant 19h.' },
      { name: 'Marchés couverts (Enfants Rouges, Aligre)', tip: 'Parfait pour déjeuner sur place ou acheter des produits frais.' },
    ],
    activities: [
      { name: 'Louvre, Orsay & Balade sur la Seine', tip: 'Réservez vos billets coupe-file plusieurs jours à l’avance.' },
      { name: 'Le Marais & Montmartre', tip: 'Explorez à pied tôt le matin pour profiter des ruelles calmes.' },
    ],
  },
  nice: {
    country: 'FR',
    label: 'Nice / Côte d’Azur',
    airport: 'Aéroport Nice Côte d’Azur (NCE · Tramway ligne 2 direct centre 25 min)',
    emergency: 'Urgences : 112 · SAMU : 15 · Police : 17',
    transport: 'Tramway Lignes 1 & 2, trains TER côtiers vers Villefranche, Monaco, Antibes et Cannes.',
    food: [
      { name: 'Cours Saleya (Vieux-Nice)', tip: 'Socca chaude, pissaladière et marché provençal le matin.' },
      { name: 'Quartier du Port', tip: 'Restaurants méditerranéens et glaciers artisanaux.' },
    ],
    activities: [
      { name: 'Colline du Château & Promenade des Anglais', tip: 'Panorama sur la Baie des Anges et coucher de soleil face à la mer.' },
      { name: 'Cap-Ferrat / Èze Village', tip: 'Accessible en 20 min de bus ou TER pour une journée entre mer et village perché.' },
    ],
  },
  lyon: {
    country: 'FR',
    label: 'Lyon / Bordeaux',
    airport: 'Aéroport Lyon-Saint-Exupéry (Rhônexpress 30 min) / Bordeaux Mérignac',
    emergency: 'Urgences : 112 · SAMU : 15',
    transport: 'Réseau métro/tram TCL (ou TBM à Bordeaux) utilisable par carte bancaire sans contact.',
    food: [
      { name: 'Bouchons lyonnais authentiques / Halles Paul Bocuse', tip: 'Privilégiez les établissements labellisés et réservez pour le dîner.' },
    ],
    activities: [
      { name: 'Vieux-Lyon, Traboules & Fourvière', tip: 'Montez en funiculaire puis redescendez à pied par les jardins.' },
    ],
  },
  barcelona: {
    country: 'ES',
    label: 'Barcelone',
    airport: 'Barcelona-El Prat (BCN · Aerobús 35 min ou Métro L9 Sud)',
    emergency: 'Emergencias : 112 · Guardia Urbana : 092',
    transport: 'Carte T-Casual (10 trajets métro/bus) · Taxis officiels jaunes et noirs.',
    food: [
      { name: 'Marché de Sant Antoni / El Nacional', tip: 'Tapas catalanes, jambon ibérique et ambiance locale loin des pièges des Ramblas.' },
      { name: 'Barceloneta & El Born', tip: 'Cafés de spécialité le matin et paella face à la mer le midi.' },
    ],
    activities: [
      { name: 'Sagrada Família & Park Güell', tip: 'Billets horodatés obligatoires à réserver en ligne au préalable.' },
      { name: 'Quartier Gothique & Passeig de Gràcia', tip: 'Architecture de Gaudí (Casa Batlló, La Pedrera) et ruelles médiévales.' },
    ],
  },
  madrid: {
    country: 'ES',
    label: 'Madrid',
    airport: 'Madrid-Barajas (MAD · Métro Ligne 8 ou Bus Exprés 24h vers Atocha)',
    emergency: 'Emergencias : 112 · Policía Nacional : 091',
    transport: 'Métro rapide dans toute la ville (carte Multi rechargeable) ; centre largement praticable à pied.',
    food: [
      { name: 'Mercado de San Miguel & La Latina', tip: 'Tapas et vermouth en fin d’après-midi dans la calle Cava Baja.' },
      { name: 'Chocolatería San Ginés', tip: 'Churros con chocolate ouverts tôt le matin et tard le soir.' },
    ],
    activities: [
      { name: 'Triangle d’Or des Musées & Retiro', tip: 'Musée du Prado, Reina Sofía et barque ou promenade dans le parc du Retiro.' },
      { name: 'Palais Royal & Temple de Debod', tip: 'Superbe point de vue sur Madrid au coucher du soleil.' },
    ],
  },
  marbella: {
    country: 'ES',
    label: 'Marbella / Málaga',
    airport: 'Aéroport de Málaga-Costa del Sol (AGP · 40 min en voiture ou bus direct)',
    emergency: 'Emergencias : 112',
    transport: 'Bus Avanza directs entre l’aéroport de Málaga et Marbella ; voiture ou Uber/Cabify recommandé sur la Costa del Sol.',
    food: [
      { name: 'Casco Antiguo (Plaza de los Naranjos)', tip: 'Rues blanches fleuries et tables andalouses en terrasse.' },
      { name: 'Chiringuitos de plage', tip: 'Espetos de sardinas grillés au feu de bois face à la Méditerranée.' },
    ],
    activities: [
      { name: 'Paseo Marítimo & Puerto Banús', tip: 'Promenade côtière à vélo ou à pied entre le centre et la marina.' },
      { name: 'Villages blancs (Mijas, Ronda)', tip: 'Excursion d’une journée à moins d’1h dans les montagnes andalouses.' },
    ],
  },
};

function isAllowedOtaUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let normalized = rawUrl.trim();
  if (!/^https?:\/\//i.test(normalized)) normalized = 'https://' + normalized;
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  const isAirbnb =
    host === 'abnb.me' || /^(?:[a-z0-9-]+\.)*airbnb\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host);
  const isBooking = /^(?:[a-z0-9-]+\.)*booking\.com$/.test(host);
  if (!isAirbnb && !isBooking) return null;
  return { url: parsed.toString(), platform: isBooking ? 'Booking.com' : 'Airbnb' };
}

function decodeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function getMeta(html, attr, val) {
  const r1 = new RegExp(`<meta[^>]+${attr}=["']${val}["'][^>]+content=["']([^"']*)["']`, 'i');
  const r2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${val}["']`, 'i');
  const m = html.match(r1) || html.match(r2);
  return m ? decodeHtml(m[1]) : '';
}

function detectCity(text, fallback = 'marrakech') {
  const hay = (text || '').toLowerCase();
  if (hay.includes('marrakech') || hay.includes('marrakesh')) return 'marrakech';
  if (hay.includes('casablanca')) return 'casablanca';
  if (hay.includes('agadir') || hay.includes('essaouira') || hay.includes('taghazout')) return 'agadir';
  if (hay.includes('paris')) return 'paris';
  if (hay.includes('nice') || hay.includes('cannes') || hay.includes('antibes')) return 'nice';
  if (hay.includes('lyon') || hay.includes('bordeaux')) return 'lyon';
  if (hay.includes('barcelon')) return 'barcelona';
  if (hay.includes('madrid')) return 'madrid';
  if (hay.includes('marbella') || hay.includes('malaga') || hay.includes('málaga')) return 'marbella';
  return GUIDEBOOK_CITIES[fallback] ? fallback : 'marrakech';
}

async function fetchOtaMetadata(rawUrl, fallbackCityKey = 'marrakech') {
  const checked = isAllowedOtaUrl(rawUrl);
  if (!checked) {
    return { valid: false, platform: null, extracted: null };
  }

  try {
    const res = await fetch(checked.url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,es;q=0.7',
      },
    });
    const html = await res.text();
    const titleTag = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const ogTitle = getMeta(html, 'property', 'og:title');
    const ogDesc = getMeta(html, 'property', 'og:description') || getMeta(html, 'name', 'description');
    const ogImage = getMeta(html, 'property', 'og:image');

    const blocked =
      !res.ok ||
      /access denied|just a moment|pardon our interruption|captcha|are you a human/i.test(
        titleTag + ' ' + html.slice(0, 2500)
      );

    if (blocked || (!ogTitle && !titleTag)) {
      return { valid: true, blocked: true, platform: checked.platform, finalUrl: res.url || checked.url };
    }

    const cleanTitle = (ogTitle || decodeHtml(titleTag))
      .split(/\s+[-–|]\s+(?:Airbnb|Booking\.com|Maisons|Hotels|Villas|Riads)/i)[0]
      .split(/\s+·\s+★/)[0]
      .trim();
    const cityKey = detectCity(`${cleanTitle} ${ogDesc} ${res.url}`, fallbackCityKey);

    return {
      valid: true,
      blocked: false,
      platform: checked.platform,
      finalUrl: res.url || checked.url,
      extracted: {
        propertyName: cleanTitle || '',
        summary: ogDesc || '',
        coverImage: ogImage || '',
        cityKey,
      },
    };
  } catch {
    return { valid: true, blocked: true, platform: checked.platform, finalUrl: checked.url };
  }
}

function buildFallbackGuidebook(opts) {
  const city = GUIDEBOOK_CITIES[opts.cityKey] || GUIDEBOOK_CITIES.marrakech;
  const lang = opts.language || 'fr';
  const propertyName = opts.propertyName || `Votre hébergement à ${city.label}`;
  const hostName = opts.hostName || 'Votre hôte';

  if (lang === 'en') {
    return {
      propertyName,
      subtitle: `${city.label} · Digital Welcome Guide`,
      welcomeTitle: `Welcome to ${propertyName}`,
      welcomeMessage: `We are delighted to host you in ${city.label}. Inside this digital guide you will find everything you need for a smooth arrival, Wi-Fi access, house essentials, and our favorite local spots curated for your stay.`,
      arrivalSteps: [
        `Check-in from ${opts.checkinTime || '15:00'} · Check-out before ${opts.checkoutTime || '11:00'}.`,
        `Airport & Arrival: ${city.airport}.`,
        `Getting around: ${city.transport}`,
      ],
      wifiNote: `Network: ${opts.wifiName || 'ProBoost_Guest_5G'} · Connect effortlessly upon arrival. Keep doors and windows closed when air conditioning is running.`,
      houseRules: [
        'Respect neighbors and quiet hours between 22:30 and 08:00.',
        'Non-smoking indoors (terraces or outdoor areas allowed where equipped).',
        'No unregistered overnight guests or parties without prior approval.',
        'Switch off A/C and lights when stepping out for the day.',
      ],
      localSpots: [
        ...city.food.map((f) => ({ category: 'Food & Cafés', name: f.name, tip: f.tip })),
        ...city.activities.map((a) => ({ category: 'Must-See & Local', name: a.name, tip: a.tip })),
      ],
      emergencyInfo: city.emergency,
      directBookingInvite: `Loved your stay at ${propertyName}? Book your next visit directly via WhatsApp with code ${opts.promoCode || 'DIRECT10'} to save up to 15% on platform service fees — shared by ${hostName}.`,
    };
  }

  if (lang === 'es') {
    return {
      propertyName,
      subtitle: `${city.label} · Guía Digital de Bienvenida`,
      welcomeTitle: `Bienvenidos a ${propertyName}`,
      welcomeMessage: `Estamos encantados de recibirte en ${city.label}. En esta guía digital encontrarás el acceso Wi-Fi, instrucciones de llegada, normas de la casa y nuestras recomendaciones locales favoritas para disfrutar tu estancia.`,
      arrivalSteps: [
        `Check-in a partir de las ${opts.checkinTime || '15:00'} · Check-out antes de las ${opts.checkoutTime || '11:00'}.`,
        `Llegada desde el aeropuerto: ${city.airport}.`,
        `Transporte local: ${city.transport}`,
      ],
      wifiNote: `Red Wi-Fi: ${opts.wifiName || 'ProBoost_Guest_5G'} · Conexión rápida disponible en todo el alojamiento.`,
      houseRules: [
        'Respetar el descanso de los vecinos entre las 22:30 y las 08:00.',
        'Prohibido fumar en el interior (permitido únicamente en terraza o patio).',
        'No se permiten fiestas ni huéspedes adicionales sin autorización previa.',
        'Apagar el aire acondicionado y luces al salir del alojamiento.',
      ],
      localSpots: [
        ...city.food.map((f) => ({ category: 'Gastronomía y Cafés', name: f.name, tip: f.tip })),
        ...city.activities.map((a) => ({ category: 'Imprescindibles', name: a.name, tip: a.tip })),
      ],
      emergencyInfo: city.emergency,
      directBookingInvite: `¿Disfrutaste tu estancia en ${propertyName}? Reserva directamente con ${hostName} por WhatsApp usando el código ${opts.promoCode || 'DIRECT10'} y evita hasta un 15 % en comisiones de plataformas.`,
    };
  }

  return {
    propertyName,
    subtitle: `${city.label} · Livret d’Accueil Digital`,
    welcomeTitle: `Bienvenue à ${propertyName}`,
    welcomeMessage: `Toute l’équipe et ${hostName} sont ravis de vous accueillir à ${city.label}. Retrouvez ici vos codes d’accès, votre Wi-Fi en un clic, les infos pratiques de l’hébergement et notre sélection d’adresses locales testées et approuvées.`,
    arrivalSteps: [
      `Arrivée (check-in) dès ${opts.checkinTime || '15:00'} · Départ (check-out) avant ${opts.checkoutTime || '11:00'}.`,
      `Accès aéroport : ${city.airport}.`,
      `Déplacements sur place : ${city.transport}`,
    ],
    wifiNote: `Réseau Wi-Fi : ${opts.wifiName || 'ProBoost_Guest_5G'} · Connexion haut débit disponible dans toutes les pièces.`,
    houseRules: [
      'Respectez le calme du voisinage entre 22h30 et 08h00.',
      'Hébergement non-fumeur à l’intérieur (terrasse/patio autorisés).',
      'Fêtes et invités extérieurs non déclarés interdits sans accord préalable.',
      'Pensez à éteindre la climatisation et les lumières lors de vos sorties.',
    ],
    localSpots: [
      ...city.food.map((f) => ({ category: 'Restaurants & Cafés', name: f.name, tip: f.tip })),
      ...city.activities.map((a) => ({ category: 'À voir & Expériences', name: a.name, tip: a.tip })),
    ],
    emergencyInfo: city.emergency,
    directBookingInvite: `Vous avez aimé votre séjour à ${propertyName} ? Pour votre prochain voyage à ${city.label}, réservez en direct sur WhatsApp avec le code ${opts.promoCode || 'DIRECT10'} et économisez jusqu’à 15 % de frais de plateforme.`,
  };
}

async function generateGuidebookWithAi(opts, otaData) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return { aiPowered: false, guidebook: buildFallbackGuidebook(opts) };
  }

  const city = GUIDEBOOK_CITIES[opts.cityKey] || GUIDEBOOK_CITIES.marrakech;
  const langMap = { fr: 'French', en: 'English', es: 'Spanish' };
  const targetLang = langMap[opts.language] || 'French';

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = [
    `Create a polished, hospitality-grade digital welcome guidebook in ${targetLang} for guests staying at a vacation rental.`,
    `City: ${city.label}.`,
    `Property Name: ${opts.propertyName || `Accommodation in ${city.label}`}.`,
    `Property Type: ${opts.propertyType || 'Riad / Villa / Apartment'}.`,
    `Host Name: ${opts.hostName || 'Your Host'}.`,
    `Check-in: ${opts.checkinTime || '15:00'}, Check-out: ${opts.checkoutTime || '11:00'}.`,
    `Wi-Fi Network: ${opts.wifiName || 'Guest_WiFi'}.`,
    `Direct booking promo code: ${opts.promoCode || 'DIRECT10'}.`,
    otaData?.summary ? `Listing context from OTA: ${otaData.summary.slice(0, 500)}` : '',
    `Include real, well-known local restaurants, cafés, transport tips, and attractions in ${city.label}. Keep every item concise, warm, accurate, and practical.`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            propertyName: { type: Type.STRING },
            subtitle: { type: Type.STRING },
            welcomeTitle: { type: Type.STRING },
            welcomeMessage: { type: Type.STRING },
            arrivalSteps: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            wifiNote: { type: Type.STRING },
            houseRules: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            localSpots: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  category: { type: Type.STRING },
                  name: { type: Type.STRING },
                  tip: { type: Type.STRING },
                },
                required: ['category', 'name', 'tip'],
              },
            },
            emergencyInfo: { type: Type.STRING },
            directBookingInvite: { type: Type.STRING },
          },
          required: [
            'propertyName',
            'subtitle',
            'welcomeTitle',
            'welcomeMessage',
            'arrivalSteps',
            'wifiNote',
            'houseRules',
            'localSpots',
            'emergencyInfo',
            'directBookingInvite',
          ],
        },
      },
    });

    const parsed = JSON.parse(response.text);
    return { aiPowered: true, guidebook: parsed };
  } catch {
    return { aiPowered: false, guidebook: buildFallbackGuidebook(opts) };
  }
}

async function createGuidebook(payload = {}) {
  const rawUrl = String(payload.url || '').trim();
  const fallbackCity = payload.cityKey && GUIDEBOOK_CITIES[payload.cityKey] ? payload.cityKey : 'marrakech';

  let otaResult = { valid: false, blocked: false, platform: null, extracted: null };
  if (rawUrl) {
    otaResult = await fetchOtaMetadata(rawUrl, fallbackCity);
    if (!otaResult.valid) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Veuillez coller un lien Airbnb ou Booking.com valide, ou laisser le champ lien vide pour générer par ville.',
      };
    }
  }

  const cityKey = otaResult.extracted?.cityKey || fallbackCity;
  const cityCfg = GUIDEBOOK_CITIES[cityKey] || GUIDEBOOK_CITIES.marrakech;

  const opts = {
    cityKey,
    language: ['fr', 'en', 'es'].includes(payload.language) ? payload.language : 'fr',
    propertyName:
      String(payload.propertyName || '').trim() ||
      otaResult.extracted?.propertyName ||
      `Riad / Villa · ${cityCfg.label}`,
    propertyType: String(payload.propertyType || '').trim() || 'Hébergement touristique',
    hostName: String(payload.hostName || '').trim() || 'Votre hôte',
    wifiName: String(payload.wifiName || '').trim() || 'ProBoost_Guest_5G',
    checkinTime: String(payload.checkinTime || '').trim() || '15:00',
    checkoutTime: String(payload.checkoutTime || '').trim() || '11:00',
    promoCode: String(payload.promoCode || '').trim() || 'DIRECT10',
  };

  const generated = await generateGuidebookWithAi(opts, otaResult.extracted);

  return {
    ok: true,
    aiPowered: generated.aiPowered,
    otaSource: rawUrl
      ? {
          platform: otaResult.platform,
          url: otaResult.finalUrl || rawUrl,
          verifiedFromLink: Boolean(!otaResult.blocked && otaResult.extracted),
          blocked: Boolean(otaResult.blocked),
          coverImage: otaResult.extracted?.coverImage || '',
        }
      : null,
    cityKey,
    cityLabel: cityCfg.label,
    guidebook: generated.guidebook,
  };
}

module.exports = {
  GUIDEBOOK_CITIES,
  createGuidebook,
  isAllowedOtaUrl,
};
