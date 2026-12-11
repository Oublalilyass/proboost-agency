/**
 * ProBoost Agency — Airbnb Listing URL Analyzer & Scorer
 * Shared between Express (server.js) and Vercel Serverless (api/airbnb-analyze.js).
 */

const CITY_BENCHMARKS = {
  marrakech: { country: 'MA', label: 'Marrakech', currency: 'MAD', median: 920 },
  casablanca: { country: 'MA', label: 'Casablanca', currency: 'MAD', median: 720 },
  agadir: { country: 'MA', label: 'Agadir / Tanger', currency: 'MAD', median: 680 },
  tanger: { country: 'MA', label: 'Tanger', currency: 'MAD', median: 700 },
  essaouira: { country: 'MA', label: 'Essaouira', currency: 'MAD', median: 760 },
  paris: { country: 'FR', label: 'Paris', currency: '€', median: 165 },
  nice: { country: 'FR', label: 'Nice', currency: '€', median: 130 },
  lyon: { country: 'FR', label: 'Lyon', currency: '€', median: 115 },
  bordeaux: { country: 'FR', label: 'Bordeaux', currency: '€', median: 120 },
  barcelona: { country: 'ES', label: 'Barcelone', currency: '€', median: 155 },
  madrid: { country: 'ES', label: 'Madrid', currency: '€', median: 135 },
  marbella: { country: 'ES', label: 'Marbella', currency: '€', median: 175 },
  malaga: { country: 'ES', label: 'Málaga', currency: '€', median: 135 },
};

function isAllowedAirbnbUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let normalized = rawUrl.trim();
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = 'https://' + normalized;
  }
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  const isAirbnb =
    host === 'abnb.me' ||
    /^(?:[a-z0-9-]+\.)*airbnb\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(host);
  if (!isAirbnb) return null;
  return parsed.toString();
}

function extractRoomId(url) {
  const m = String(url).match(/\/(?:rooms|h)\/([a-zA-Z0-9_-]+)/i);
  return m ? m[1] : null;
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .trim();
}

function getMetaContent(html, attrName, attrVal) {
  const re1 = new RegExp(
    `<meta[^>]+${attrName}=["']${attrVal}["'][^>]+content=["']([^"']*)["']`,
    'i'
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+${attrName}=["']${attrVal}["']`,
    'i'
  );
  const m = html.match(re1) || html.match(re2);
  return m ? decodeHtmlEntities(m[1]) : '';
}

function detectCityKey(text, fallbackCityKey = 'marrakech') {
  const hay = (text || '').toLowerCase();
  if (hay.includes('marrakech') || hay.includes('marrakesh')) return 'marrakech';
  if (hay.includes('casablanca')) return 'casablanca';
  if (hay.includes('agadir')) return 'agadir';
  if (hay.includes('tanger') || hay.includes('tangier')) return 'tanger';
  if (hay.includes('essaouira')) return 'essaouira';
  if (hay.includes('paris')) return 'paris';
  if (hay.includes('nice')) return 'nice';
  if (hay.includes('lyon')) return 'lyon';
  if (hay.includes('bordeaux')) return 'bordeaux';
  if (hay.includes('barcelon')) return 'barcelona';
  if (hay.includes('madrid')) return 'madrid';
  if (hay.includes('marbella')) return 'marbella';
  if (hay.includes('málaga') || hay.includes('malaga')) return 'malaga';
  return fallbackCityKey && CITY_BENCHMARKS[fallbackCityKey] ? fallbackCityKey : 'marrakech';
}

function parseJsonLdBlocks(html) {
  const blocks = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed)) blocks.push(...parsed);
      else if (parsed && typeof parsed === 'object') blocks.push(parsed);
    } catch {
      // Ignore malformed JSON-LD block
    }
  }
  return blocks;
}

function parseAirbnbHtml(html, finalUrl, fallbackCityKey) {
  const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleTagMatch ? decodeHtmlEntities(titleTagMatch[1]) : '';
  const ogTitle = getMetaContent(html, 'property', 'og:title');
  const ogDesc = getMetaContent(html, 'property', 'og:description');
  const metaDesc = getMetaContent(html, 'name', 'description');
  const ogImage = getMetaContent(html, 'property', 'og:image');

  const blockedSignals =
    /access denied|just a moment|pardon our interruption|are you a human|captcha/i.test(
      pageTitle + ' ' + html.slice(0, 3000)
    ) || (!pageTitle && !ogTitle && html.length < 4000);

  if (blockedSignals) {
    return { blocked: true, finalUrl, roomId: extractRoomId(finalUrl) };
  }

  let listingTitle = '';
  let description = ogDesc || metaDesc || '';
  let coverImage = ogImage || '';
  let rating = null;
  let reviewCount = null;
  let photoCount = null;
  let captionedPhotos = null;
  let price = null;
  let currency = null;
  let isSuperhost = null;
  let isGuestFavorite = null;
  let instantBook = null;
  let cityName = '';
  let hasAmenitiesKeywords = false;

  // 1. JSON-LD Inspection
  const ldBlocks = parseJsonLdBlocks(html);
  for (const item of ldBlocks) {
    const t = String(item['@type'] || '').toLowerCase();
    if (/vacationrental|lodgingbusiness|product|apartment|house|hotel|bedandbreakfast/.test(t)) {
      if (item.name && !listingTitle) listingTitle = decodeHtmlEntities(String(item.name));
      if (item.description && String(item.description).length > description.length) {
        description = decodeHtmlEntities(String(item.description));
      }
      if (Array.isArray(item.image)) {
        photoCount = Math.max(photoCount || 0, item.image.length);
        if (!coverImage && item.image[0]) coverImage = String(item.image[0]);
      } else if (typeof item.image === 'string' && !coverImage) {
        coverImage = item.image;
      }
      if (item.aggregateRating) {
        const rv = parseFloat(item.aggregateRating.ratingValue);
        const rc = parseInt(item.aggregateRating.reviewCount || item.aggregateRating.ratingCount, 10);
        if (!Number.isNaN(rv)) rating = rv;
        if (!Number.isNaN(rc)) reviewCount = rc;
      }
      if (item.address && typeof item.address === 'object') {
        cityName = item.address.addressLocality || item.address.addressRegion || cityName;
      }
    }
  }

  // 2. Embedded Airbnb state extraction (regex over hydrated payload)
  const embeddedTitle =
    html.match(/"listingTitle"\s*:\s*"((?:\\.|[^"\\])+)"/) ||
    html.match(/"pdpTitle"\s*:\s*"((?:\\.|[^"\\])+)"/) ||
    html.match(/"name"\s*:\s*"((?:\\.|[^"\\]){8,90})"\s*,\s*"personCapacity"/);
  if (embeddedTitle && embeddedTitle[1]) {
    try {
      listingTitle = JSON.parse(`"${embeddedTitle[1]}"`);
    } catch {
      listingTitle = decodeHtmlEntities(embeddedTitle[1]);
    }
  }

  // Clean up ogTitle / pageTitle if embeddedTitle wasn't found
  if (!listingTitle) {
    const rawHeaderTitle = ogTitle || pageTitle;
    // Airbnb titles often look like "Villa Atlas - Villas for Rent in Marrakech..." or "Riad · ★4.91 · ..."
    listingTitle = rawHeaderTitle
      .split(/\s+[-–|]\s+(?:Airbnb|Maisons|Appartements|Villas|Riads|Houses|Apartments|Alquiler)/i)[0]
      .split(/\s+·\s+★/)[0]
      .trim();
  }

  // Extract rating & review count from JSON or meta text
  const starJson =
    html.match(/"starRating"\s*:\s*([0-9]+(?:\.[0-9]+)?)/) ||
    html.match(/"overallRating"\s*:\s*([0-9]+(?:\.[0-9]+)?)/) ||
    html.match(/"guestSatisfactionOverall"\s*:\s*([0-9]+(?:\.[0-9]+)?)/);
  if (starJson && !rating) rating = parseFloat(starJson[1]);

  const revJson =
    html.match(/"reviewCount"\s*:\s*(\d+)/) ||
    html.match(/"visibleReviewCount"\s*:\s*(\d+)/) ||
    html.match(/"reviewsCount"\s*:\s*(\d+)/);
  if (revJson && reviewCount === null) reviewCount = parseInt(revJson[1], 10);

  // Meta star & review fallback (e.g. "★4.89 · 42 reviews" or "4,89 (42)")
  const metaBlob = `${pageTitle} ${ogTitle} ${ogDesc} ${metaDesc}`;
  if (rating === null) {
    const starMeta = metaBlob.match(/(?:★|note\s*:?\s*)([3-5][.,]\d{1,2})/i);
    if (starMeta) rating = parseFloat(starMeta[1].replace(',', '.'));
  }
  if (reviewCount === null) {
    const revMeta = metaBlob.match(/(\d+)\s*(?:reviews?|commentaires?|avis|evaluaciones?|reseñas?)/i);
    if (revMeta) reviewCount = parseInt(revMeta[1], 10);
  }

  // Photos count & captions from embedded media/picture URLs
  const picCountMatch = html.match(/"pictureCount"\s*:\s*(\d+)/) || html.match(/"photoCount"\s*:\s*(\d+)/);
  if (picCountMatch) {
    photoCount = Math.max(photoCount || 0, parseInt(picCountMatch[1], 10));
  }

  const muscacheMatches = html.match(/https:\/\/a0\.muscache\.com\/im\/pictures\/[a-zA-Z0-9_\/.-]+/g) || [];
  const uniqueListingPics = new Set(
    muscacheMatches
      .map((u) => u.split('?')[0])
      .filter((u) => !/\/user\/|\/AirbnbPlatformAssets\/|\/pictures\/airbnb-platform-assets\//i.test(u))
  );
  if (uniqueListingPics.size > (photoCount || 0)) {
    photoCount = uniqueListingPics.size;
  }

  const captionMatches = html.match(/"accessibilityLabel"\s*:\s*"[^"]{12,}"|"caption"\s*:\s*"[^"]{4,}"/g) || [];
  if (captionMatches.length > 0) {
    captionedPhotos = captionMatches.length;
  }

  // Superhost / Guest Favorite / Instant Book
  if (/"isSuperhost"\s*:\s*true/i.test(html) || /superhost|superhôte|superanfitrión/i.test(metaBlob)) {
    isSuperhost = true;
  } else if (/"isSuperhost"\s*:\s*false/i.test(html)) {
    isSuperhost = false;
  }

  if (/"isGuestFavorite"\s*:\s*true/i.test(html) || /coup de c[oœ]ur|guest favorite|favorito entre hu[eé]spedes/i.test(metaBlob)) {
    isGuestFavorite = true;
  }

  if (/"isInstantBookable"\s*:\s*true|"instantBook"\s*:\s*true/i.test(html)) {
    instantBook = true;
  }

  // City extraction
  if (!cityName) {
    const cityJson = html.match(/"localizedCity"\s*:\s*"([^"]+)"/) || html.match(/"city"\s*:\s*"([^"]+)"/);
    if (cityJson) cityName = decodeHtmlEntities(cityJson[1]);
  }
  const cityKey = detectCityKey(`${cityName} ${pageTitle} ${ogTitle} ${ogDesc}`, fallbackCityKey);

  // Nightly price if present in payload
  const priceMatch =
    html.match(/"accessibilityLabel"\s*:\s*"(\d[\d\s.,]*)\s*(MAD|DH|€|\$|EUR)\s*(?:par nuit|per night|por noche|night|nuit)/i) ||
    html.match(/"price"\s*:\s*"?(?:€|\$|MAD|DH)?\s*(\d{2,5})"?/);
  if (priceMatch) {
    const num = parseFloat(String(priceMatch[1]).replace(/[\s,]/g, ''));
    if (!Number.isNaN(num) && num >= 15 && num <= 50000) {
      price = num;
      if (priceMatch[2]) currency = priceMatch[2].toUpperCase() === 'DH' ? 'MAD' : priceMatch[2];
    }
  }

  // Amenities / Wi-Fi / Self check-in detection
  if (/wi-?fi|fibre|fiber|climatisation|air conditioning|aire acondicionado|self check-?in|arriv[eé]e autonome|llegada aut[oó]noma/i.test(html)) {
    hasAmenitiesKeywords = true;
  }

  const verifiedFieldCount = [
    Boolean(listingTitle),
    photoCount !== null && photoCount > 0,
    rating !== null,
    reviewCount !== null,
    price !== null,
  ].filter(Boolean).length;

  return {
    blocked: verifiedFieldCount === 0 && !listingTitle,
    finalUrl,
    roomId: extractRoomId(finalUrl),
    listingTitle,
    description,
    coverImage,
    photoCount,
    captionedPhotos,
    rating,
    reviewCount,
    isSuperhost,
    isGuestFavorite,
    instantBook,
    price,
    currency: currency || CITY_BENCHMARKS[cityKey].currency,
    cityName: cityName || CITY_BENCHMARKS[cityKey].label,
    cityKey,
    hasAmenitiesKeywords,
    verifiedFields: {
      title: Boolean(listingTitle),
      photos: photoCount !== null && photoCount > 0,
      rating: rating !== null,
      reviews: reviewCount !== null,
      price: price !== null,
      coverImage: Boolean(coverImage),
    },
  };
}

function buildSuggestedTitle(cityLabel, originalTitle) {
  const low = (originalTitle || '').toLowerCase();
  const type = low.includes('riad')
    ? 'Riad'
    : low.includes('villa')
    ? 'Villa'
    : low.includes('loft')
    ? 'Loft'
    : low.includes('studio')
    ? 'Studio'
    : 'Appartement';
  const feat = low.includes('piscine') || low.includes('pool')
    ? 'Piscine & Terrasse'
    : low.includes('mer') || low.includes('sea') || low.includes('playa')
    ? 'Vue Mer & Terrasse'
    : 'Terrasse, Clim & Fibre';
  return `${type} Lumineux ${cityLabel} · ${feat}`.slice(0, 50);
}

function scoreListingInput(input) {
  const cityKey = input.cityKey && CITY_BENCHMARKS[input.cityKey] ? input.cityKey : 'marrakech';
  const city = CITY_BENCHMARKS[cityKey];
  const fixes = [];

  // 1. Photos (0 - 25)
  const photoCount = Math.max(0, Number(input.photoCount ?? 0));
  const photoPro = Boolean(input.photoPro);
  const photoCaptions = Boolean(input.photoCaptions);
  const photoLifestyle = Boolean(input.photoLifestyle);

  let photoPts = 0;
  if (photoCount >= 28) photoPts += 11;
  else if (photoCount >= 20) photoPts += 9;
  else if (photoCount >= 12) photoPts += 6;
  else if (photoCount >= 5) photoPts += 4;
  else photoPts += 2;

  if (photoPro) photoPts += 6;
  if (photoCaptions) photoPts += 4;
  if (photoLifestyle) photoPts += 4;
  photoPts = Math.min(25, photoPts);

  if (photoCount < 22) {
    const missing = Math.max(1, 25 - photoCount);
    fixes.push({
      pillar: 'Photos',
      gain: photoCount < 12 ? 7 : 5,
      title: `Ajouter ${missing} photos haute définition (objectif 25+ clichés)`,
      detail: `${photoCount} photo(s) détectée(s). Les annonces performantes à ${city.label} affichent 22 à 32 photos montrant chaque chambre, la salle de bain, l'extérieur et la vue.`,
    });
  }
  if (!photoPro) {
    fixes.push({
      pillar: 'Photos',
      gain: 6,
      title: 'Optimiser la photo de couverture (grand angle & lumière naturelle)',
      detail: 'Votre première photo détermine votre taux de clic sur Airbnb. Utilisez une prise de vue horizontale, lumineuse et sans texte superposé montrant l’espace phare.',
    });
  }
  if (!photoCaptions || !photoLifestyle) {
    fixes.push({
      pillar: 'Photos',
      gain: !photoCaptions && !photoLifestyle ? 7 : 4,
      title: 'Ajouter des légendes descriptives et ordonner les 5 premières photos',
      detail: 'Nommez chaque espace (lit king-size, Wi-Fi fibre, terrasse) et placez vos 5 meilleurs visuels en tête pour convaincre dès le premier défilement.',
    });
  }

  // 2. Title & SEO (0 - 25)
  const titleRaw = String(input.listingTitle || '').trim();
  const len = titleRaw.length;
  const descComplete = Boolean(input.descComplete);
  const amenitiesWork = Boolean(input.amenitiesWork);
  const powerKeywords =
    /piscine|pool|vue|view|vista|terrasse|terrace|terraza|fibre|wifi|clim|aire|riad|villa|mer|sea|playa|plage|m[eé]tro|metro|centre|center|centro|gu[eé]liz|m[eé]dina|marais|eixample|sol|parking/i;
  const hasKeyword = powerKeywords.test(titleRaw);
  const hasAllCaps = len >= 8 && titleRaw === titleRaw.toUpperCase() && /[A-Z]/.test(titleRaw);

  let titlePts = 0;
  if (len >= 34 && len <= 52) titlePts += 9;
  else if (len >= 22 && len <= 60) titlePts += 6;
  else if (len > 0) titlePts += 3;

  if (hasKeyword) titlePts += 6;
  if (!hasAllCaps && len > 0) titlePts += 2;
  if (descComplete) titlePts += 4;
  if (amenitiesWork) titlePts += 4;
  titlePts = Math.min(25, titlePts);

  if (len < 34 || len > 55 || !hasKeyword || hasAllCaps) {
    fixes.push({
      pillar: 'Titre & SEO',
      gain: (!hasKeyword ? 6 : 0) + (len < 34 || len > 55 ? 4 : 2),
      title: 'Réécrire le titre entre 38 et 50 caractères avec quartier + atout fort',
      detail:
        len < 34
          ? `Votre titre actuel (${len} caractères) est trop court et manque de mots-clés recherchés à ${city.label} (ex. Piscine, Terrasse, Fibre, Métro).`
          : len > 55
          ? `Votre titre (${len} caractères) dépasse la limite mobile et sera tronqué. Placez vos arguments principaux dans les 50 premiers caractères.`
          : `Ajoutez un repère de quartier à ${city.label} et un équipement différenciant en évitant les majuscules intégrales.`,
    });
  }
  if (!amenitiesWork || !descComplete) {
    fixes.push({
      pillar: 'Titre & SEO',
      gain: !amenitiesWork && !descComplete ? 7 : 4,
      title: 'Mettre en avant le Wi-Fi fibre, la climatisation et l’arrivée autonome',
      detail: 'Ces trois filtres figurent parmi les plus cochés sur Airbnb au Maroc, en France et en Espagne ; leur absence réduit la visibilité dans les recherches filtrées.',
    });
  }

  // 3. Reviews (0 - 25)
  const rating = input.rating !== null && input.rating !== undefined ? Number(input.rating) : 0;
  const reviewCount = Math.max(0, Number(input.reviewCount ?? 0));
  const isSuperhost = Boolean(input.isSuperhost);
  const fastReply = Boolean(input.fastReply);

  let reviewPts = 0;
  if (rating >= 4.9) reviewPts += 11;
  else if (rating >= 4.8) reviewPts += 9;
  else if (rating >= 4.65) reviewPts += 6;
  else if (rating > 0) reviewPts += 3;

  if (reviewCount >= 35) reviewPts += 7;
  else if (reviewCount >= 15) reviewPts += 5;
  else if (reviewCount >= 5) reviewPts += 3;
  else if (reviewCount > 0) reviewPts += 1;

  if (isSuperhost) reviewPts += 4;
  if (fastReply) reviewPts += 3;
  reviewPts = Math.min(25, reviewPts);

  if (rating > 0 && rating < 4.85) {
    fixes.push({
      pillar: 'Avis',
      gain: 5,
      title: `Remonter la note moyenne de ${rating.toFixed(2)} vers 4,85+`,
      detail: 'Vérifiez les remarques récentes (propreté, literie, check-in) et envoyez un message à J+1 pendant le séjour pour résoudre tout détail avant le départ.',
    });
  }
  if (reviewCount < 20 || !isSuperhost) {
    fixes.push({
      pillar: 'Avis',
      gain: reviewCount < 15 ? 6 : 4,
      title: 'Augmenter le volume d’avis et viser le badge Superhost / Coup de cœur',
      detail: `Avec ${reviewCount} avis, laissez systématiquement un avis aux voyageurs dès leur départ pour déclencher leur évaluation en retour et renforcer la preuve sociale.`,
    });
  }

  // 4. Price & Conversion (0 - 25)
  const price = Number(input.price || city.median);
  const cleaning = Math.max(0, Number(input.cleaningFee ?? 0));
  const dynamicPricing = Boolean(input.dynamicPricing);
  const instantBook = Boolean(input.instantBook);
  const hasDirectSite = Boolean(input.hasDirectSite);

  const ratio = price / city.median;
  let pricePts = 0;
  if (ratio >= 0.85 && ratio <= 1.15) pricePts += 9;
  else if (ratio >= 0.72 && ratio <= 1.28) pricePts += 6;
  else pricePts += 3;

  const cleanRatio = price > 0 ? cleaning / price : 0;
  if (cleanRatio <= 0.35) pricePts += 4;
  else if (cleanRatio <= 0.55) pricePts += 2;

  if (dynamicPricing) pricePts += 4;
  if (instantBook) pricePts += 4;
  if (hasDirectSite) pricePts += 4;
  pricePts = Math.min(25, pricePts);

  if (ratio > 1.18) {
    fixes.push({
      pillar: 'Prix & Conversion',
      gain: 6,
      title: `Calibrer le tarif nuitée (${price} vs médiane ${city.median} ${city.currency})`,
      detail: `Votre tarif dépasse de ${Math.round((ratio - 1) * 100)} % le repère à ${city.label}. Activez une tarification dynamique pour combler les nuits creuses en semaine.`,
    });
  } else if (!dynamicPricing) {
    fixes.push({
      pillar: 'Prix & Conversion',
      gain: 4,
      title: 'Activer la tarification dynamique selon les saisons et week-ends',
      detail: `Un tarif fixe laisse des nuits vides en basse saison à ${city.label} et sous-vend les périodes de forte demande.`,
    });
  }

  if (cleanRatio > 0.38) {
    fixes.push({
      pillar: 'Prix & Conversion',
      gain: 4,
      title: 'Alléger les frais de ménage sur les courts séjours',
      detail: `Des frais de ${cleaning} ${city.currency} (${Math.round(cleanRatio * 100)} % d'une nuit) gonflent le prix affiché pour 2–3 nuits. Intégrez-en une partie dans le tarif nuitée.`,
    });
  }

  if (!hasDirectSite) {
    fixes.push({
      pillar: 'Réservation directe',
      gain: 4,
      title: 'Créer un site de réservation directe (0 % commission OTA)',
      detail: `Économisez 15 à 18 % de commissions Airbnb/Booking en captant les recherches Google et clients fidèles directement sur votre site à ${city.label}.`,
    });
  }

  if (!instantBook) {
    fixes.push({
      pillar: 'Conversion',
      gain: 4,
      title: 'Activer la réservation instantanée avec règles de maison claires',
      detail: 'Les voyageurs sur mobile réservent majoritairement les annonces disponibles immédiatement sans délai d’attente.',
    });
  }

  fixes.sort((a, b) => b.gain - a.gain);
  const top3Fixes = [];
  const usedPillars = new Set();
  for (const fix of fixes) {
    if (!usedPillars.has(fix.pillar)) {
      top3Fixes.push(fix);
      usedPillars.add(fix.pillar);
    }
    if (top3Fixes.length === 3) break;
  }
  for (const fix of fixes) {
    if (top3Fixes.length === 3) break;
    if (!top3Fixes.includes(fix)) top3Fixes.push(fix);
  }
  if (top3Fixes.length === 0) {
    top3Fixes.push({
      pillar: 'Croissance',
      gain: 0,
      title: 'Maintenir vos standards et développer vos réservations directes',
      detail: 'Votre annonce couvre déjà les critères clés. Renouvelez vos photos chaque saison et captez des réservations directes sans commission.',
    });
  }

  const totalScore = Math.min(100, photoPts + titlePts + reviewPts + pricePts);
  return {
    totalScore,
    pillars: {
      photos: photoPts,
      title: titlePts,
      reviews: reviewPts,
      price: pricePts,
    },
    top3Fixes,
    allFixesCount: fixes.length,
    potentialGain: Math.min(100 - totalScore, top3Fixes.reduce((acc, f) => acc + f.gain, 0)),
    suggestedTitle: buildSuggestedTitle(city.label, titleRaw),
    city,
  };
}

async function analyzeAirbnbUrl(rawUrl, fallbackCityKey = 'marrakech') {
  const validUrl = isAllowedAirbnbUrl(rawUrl);
  if (!validUrl) {
    return {
      ok: false,
      statusCode: 400,
      error: "Veuillez saisir un lien Airbnb valide (ex. https://www.airbnb.com/rooms/12345678).",
    };
  }

  try {
    const response = await fetch(validUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7,es;q=0.6',
        'Cache-Control': 'no-cache',
      },
    });

    const html = await response.text();
    if (!response.ok || !html) {
      return {
        ok: true,
        verified: false,
        blocked: true,
        url: response.url || validUrl,
        roomId: extractRoomId(response.url || validUrl),
        reason: `Airbnb a limité l'accès automatisé (HTTP ${response.status}). Complétez les champs ci-dessous pour obtenir votre score exact sur 100.`,
      };
    }

    const parsed = parseAirbnbHtml(html, response.url || validUrl, fallbackCityKey);
    if (parsed.blocked) {
      return {
        ok: true,
        verified: false,
        blocked: true,
        url: parsed.finalUrl,
        roomId: parsed.roomId,
        reason: "Airbnb protège cette fiche contre l'analyse automatique depuis le serveur. Renseignez vos métriques ci-dessous pour générer votre score sur 100 et vos 3 corrections.",
      };
    }

    const city = CITY_BENCHMARKS[parsed.cityKey] || CITY_BENCHMARKS.marrakech;
    const evaluation = scoreListingInput({
      cityKey: parsed.cityKey,
      photoCount: parsed.photoCount ?? 15,
      photoPro: Boolean(parsed.coverImage),
      photoCaptions: (parsed.captionedPhotos || 0) >= 4,
      photoLifestyle: (parsed.photoCount || 0) >= 18,
      listingTitle: parsed.listingTitle,
      descComplete: (parsed.description || '').length >= 80,
      amenitiesWork: parsed.hasAmenitiesKeywords,
      rating: parsed.rating ?? 4.75,
      reviewCount: parsed.reviewCount ?? 10,
      isSuperhost: Boolean(parsed.isSuperhost || parsed.isGuestFavorite),
      fastReply: true,
      price: parsed.price ?? city.median,
      cleaningFee: Math.round((parsed.price ?? city.median) * 0.28),
      dynamicPricing: false,
      instantBook: Boolean(parsed.instantBook),
      hasDirectSite: false,
    });

    return {
      ok: true,
      verified: true,
      blocked: false,
      url: parsed.finalUrl,
      roomId: parsed.roomId,
      extracted: {
        listingTitle: parsed.listingTitle,
        description: parsed.description,
        coverImage: parsed.coverImage,
        photoCount: parsed.photoCount,
        captionedPhotos: parsed.captionedPhotos,
        rating: parsed.rating,
        reviewCount: parsed.reviewCount,
        isSuperhost: parsed.isSuperhost,
        isGuestFavorite: parsed.isGuestFavorite,
        instantBook: parsed.instantBook,
        price: parsed.price,
        currency: parsed.currency,
        cityName: parsed.cityName,
        cityKey: parsed.cityKey,
        hasAmenitiesKeywords: parsed.hasAmenitiesKeywords,
        verifiedFields: parsed.verifiedFields,
      },
      evaluation,
    };
  } catch (err) {
    return {
      ok: true,
      verified: false,
      blocked: true,
      url: validUrl,
      roomId: extractRoomId(validUrl),
      reason: "La connexion vers Airbnb a expiré. Utilisez le formulaire ci-dessous pour auditer votre annonce en 15 secondes.",
    };
  }
}

module.exports = {
  CITY_BENCHMARKS,
  analyzeAirbnbUrl,
  scoreListingInput,
  isAllowedAirbnbUrl,
};
