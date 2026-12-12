/**
 * ProBoost Agency — Real Estate & Airbnb Listing Generator (FR / EN / AR)
 * Server-side @google/genai integration with strict factual grounding,
 * character-limit enforcement, input validation, and IP sliding-window rate limiting.
 */

const { GoogleGenAI, Type, ThinkingLevel } = require('@google/genai');

const ALLOWED_LISTING_TYPES = new Set(['airbnb', 'long_term', 'sale']);
const ALLOWED_TONES = new Set(['professional', 'warm', 'luxury']);
const ALLOWED_LANGUAGES = new Set(['fr', 'en', 'ar']);

// In-memory rate limiter (per-IP cooldown + sliding window)
const rateStore = new Map();
const COOLDOWN_MS = 4000;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 10;

function getClientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (fwd) {
    return String(fwd).split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || req.ip || 'unknown';
}

function checkRateLimit(req) {
  const now = Date.now();
  const ip = getClientIp(req);
  if (rateStore.size > 2000) {
    for (const [k, entry] of rateStore.entries()) {
      if (now - entry.lastAt > WINDOW_MS) rateStore.delete(k);
    }
  }

  const entry = rateStore.get(ip) || { timestamps: [], lastAt: 0 };
  entry.timestamps = entry.timestamps.filter((ts) => now - ts < WINDOW_MS);

  if (entry.lastAt && now - entry.lastAt < COOLDOWN_MS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((COOLDOWN_MS - (now - entry.lastAt)) / 1000));
    return { allowed: false, retryAfterSeconds, reason: 'cooldown' };
  }

  if (entry.timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    const oldest = entry.timestamps[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSeconds, reason: 'window' };
  }

  entry.timestamps.push(now);
  entry.lastAt = now;
  rateStore.set(ip, entry);
  return { allowed: true };
}

function cleanStr(val, maxLen = 200) {
  return String(val == null ? '' : val).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function clampAtWordBoundary(text, maxLen) {
  const clean = cleanStr(text, maxLen * 2);
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace > Math.floor(maxLen * 0.6)) {
    return slice.slice(0, lastSpace).replace(/[,:;.\-–—]+$/u, '').trim();
  }
  return slice.replace(/[,:;.\-–—]+$/u, '').trim();
}

function validateAndNormalizeInput(body = {}) {
  if (body.hp && String(body.hp).trim() !== '') {
    return { ok: false, statusCode: 400, error: 'Invalid request payload.' };
  }

  const listingType = cleanStr(body.listingType, 30).toLowerCase();
  if (!ALLOWED_LISTING_TYPES.has(listingType)) {
    return { ok: false, statusCode: 400, error: 'Listing type must be airbnb, long_term, or sale.' };
  }

  const propertyType = cleanStr(body.propertyType, 80);
  if (propertyType.length < 2) {
    return { ok: false, statusCode: 400, error: 'Please specify a valid property type.' };
  }

  const city = cleanStr(body.city, 80);
  if (city.length < 2) {
    return { ok: false, statusCode: 400, error: 'Please enter the city where the property is located.' };
  }

  const neighborhood = cleanStr(body.neighborhood, 80);

  const bedrooms = Number(body.bedrooms);
  const bathrooms = Number(body.bathrooms);
  const surfaceM2 = Number(body.surfaceM2);
  const maxGuestsRaw = body.maxGuests === '' || body.maxGuests == null ? null : Number(body.maxGuests);

  if (!Number.isFinite(bedrooms) || bedrooms < 0 || bedrooms > 50) {
    return { ok: false, statusCode: 400, error: 'Bedrooms must be between 0 and 50.' };
  }
  if (!Number.isFinite(bathrooms) || bathrooms < 0 || bathrooms > 50) {
    return { ok: false, statusCode: 400, error: 'Bathrooms must be between 0 and 50.' };
  }
  if (!Number.isFinite(surfaceM2) || surfaceM2 < 5 || surfaceM2 > 50000) {
    return { ok: false, statusCode: 400, error: 'Surface area (m²) must be between 5 and 50,000.' };
  }
  if (listingType === 'airbnb') {
    if (maxGuestsRaw == null || !Number.isFinite(maxGuestsRaw) || maxGuestsRaw < 1 || maxGuestsRaw > 50) {
      return { ok: false, statusCode: 400, error: 'Max guests must be between 1 and 50 for short-term rentals.' };
    }
  } else if (maxGuestsRaw != null && (!Number.isFinite(maxGuestsRaw) || maxGuestsRaw < 1 || maxGuestsRaw > 50)) {
    return { ok: false, statusCode: 400, error: 'Max guests must be between 1 and 50.' };
  }

  const price = cleanStr(body.price, 60);
  const rawAmenities = Array.isArray(body.amenities) ? body.amenities : [];
  const amenities = [...new Set(rawAmenities.map((a) => cleanStr(a, 60)).filter(Boolean))].slice(0, 25);
  const customAmenities = cleanStr(body.customAmenities, 240);
  const nearbyPlaces = cleanStr(body.nearbyPlaces, 300);
  const targetAudience = cleanStr(body.targetAudience, 160);

  const tone = cleanStr(body.tone, 30).toLowerCase() || 'professional';
  if (!ALLOWED_TONES.has(tone)) {
    return { ok: false, statusCode: 400, error: 'Tone must be professional, warm, or luxury.' };
  }

  const rawLanguages = Array.isArray(body.languages) ? body.languages : [];
  const languages = [...new Set(rawLanguages.map((l) => cleanStr(l, 10).toLowerCase()).filter((l) => ALLOWED_LANGUAGES.has(l)))];
  if (languages.length === 0) {
    return { ok: false, statusCode: 400, error: 'Please select at least one output language (FR, EN, or AR).' };
  }

  return {
    ok: true,
    data: {
      listingType,
      propertyType,
      city,
      neighborhood,
      bedrooms: Math.round(bedrooms),
      bathrooms: Math.round(bathrooms * 2) / 2,
      maxGuests: maxGuestsRaw != null ? Math.round(maxGuestsRaw) : null,
      surfaceM2: Math.round(surfaceM2),
      price,
      amenities,
      customAmenities,
      nearbyPlaces,
      targetAudience,
      tone,
      languages,
      regenerate: Boolean(body.regenerate),
      variationNote: cleanStr(body.variationNote, 80),
    },
  };
}

function buildLanguageSchema(maxTitleChars) {
  return {
    type: Type.OBJECT,
    properties: {
      titles: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: `Exactly 3 distinct listing title options, each strictly <= ${maxTitleChars} characters.`,
      },
      shortSummary: {
        type: Type.STRING,
        description: 'Concise 1-2 sentence listing hook.',
      },
      fullDescription: {
        type: Type.STRING,
        description: 'Structured, scannable property description written natively in the target language.',
      },
      highlights: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '4 to 6 crisp factual bullet highlights based strictly on provided amenities and specs.',
      },
      seoMetaDescription: {
        type: Type.STRING,
        description: 'SEO meta description strictly <= 155 characters.',
      },
      keywords: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Exactly 5 natural, high-intent local search keywords in the target language.',
      },
    },
    required: ['titles', 'shortSummary', 'fullDescription', 'highlights', 'seoMetaDescription', 'keywords'],
  };
}

function buildResponseSchema(languages, maxTitleChars) {
  const properties = {};
  const required = [];
  for (const lang of languages) {
    properties[lang] = buildLanguageSchema(maxTitleChars);
    required.push(lang);
  }
  return {
    type: Type.OBJECT,
    properties,
    required,
  };
}

function sanitizeLanguageBlock(block, maxTitleChars) {
  const titles = (Array.isArray(block?.titles) ? block.titles : [])
    .slice(0, 3)
    .map((t) => clampAtWordBoundary(t, maxTitleChars))
    .filter(Boolean);

  const highlights = (Array.isArray(block?.highlights) ? block.highlights : [])
    .slice(0, 8)
    .map((h) => cleanStr(h, 160))
    .filter(Boolean);

  const keywords = (Array.isArray(block?.keywords) ? block.keywords : [])
    .slice(0, 5)
    .map((k) => cleanStr(k, 80))
    .filter(Boolean);

  return {
    titles,
    shortSummary: cleanStr(block?.shortSummary, 420),
    fullDescription: String(block?.fullDescription || '').trim().slice(0, 3500),
    highlights,
    seoMetaDescription: clampAtWordBoundary(block?.seoMetaDescription || '', 155),
    keywords,
  };
}

async function generateListings(rawBody, req) {
  const validated = validateAndNormalizeInput(rawBody);
  if (!validated.ok) {
    return validated;
  }

  const rate = checkRateLimit(req);
  if (!rate.allowed) {
    return {
      ok: false,
      statusCode: 429,
      retryAfterSeconds: rate.retryAfterSeconds,
      error:
        rate.reason === 'cooldown'
          ? `Please wait ${rate.retryAfterSeconds}s before sending another generation request.`
          : `Rate limit reached. Please try again in ${rate.retryAfterSeconds}s.`,
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Gemini API key is not configured on the server (GEMINI_API_KEY).',
    };
  }

  const input = validated.data;
  const maxTitleChars = input.listingType === 'airbnb' ? 50 : 70;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const systemInstruction = [
    'You are a senior real estate and short-term rental copywriter specializing in SEO and GEO.',
    'Generate property listing assets ONLY for the language keys requested in the schema.',
    'CRITICAL GROUNDING RULE: Use ONLY the exact property details provided by the user.',
    'NEVER invent, infer, or add amenities, distances, travel times, views, floor numbers, architectural styles, parking, Wi-Fi speeds, concierge claims, or nearby places that the user did not supply.',
    'If optional fields (neighborhood, price, nearbyPlaces, targetAudience, maxGuests) are empty, omit them gracefully rather than fabricating details.',
    'NATIVE WRITING RULE: Write idiomatic, natural-sounding copy in each requested language:',
    '- fr: Natural French real estate / Airbnb phrasing (never clunky translation).',
    '- en: Natural, persuasive English real estate / hospitality phrasing.',
    '- ar: Natural, polished Modern Standard Arabic suitable for real estate and Airbnb listings (full RTL phrasing, never word-for-word translation).',
    `CHARACTER LIMITS (STRICT):`,
    `- Every title in "titles" MUST be <= ${maxTitleChars} characters (count spaces and punctuation). Produce 3 distinct angles.`,
    '- "seoMetaDescription" MUST be <= 155 characters.',
    '- "keywords" MUST contain exactly 5 relevant local search terms in that language.',
    '- "highlights" MUST contain 4 to 6 concise bullet points strictly summarizing provided specs/amenities.',
  ].join('\n');

  const promptPayload = {
    listingCategory:
      input.listingType === 'airbnb'
        ? 'Airbnb / Short-Term Vacation Rental'
        : input.listingType === 'long_term'
        ? 'Long-Term Rental'
        : 'Property for Sale',
    propertyType: input.propertyType,
    city: input.city,
    neighborhood: input.neighborhood || null,
    bedrooms: input.bedrooms,
    bathrooms: input.bathrooms,
    maxGuests: input.maxGuests,
    surfaceSquareMeters: input.surfaceM2,
    price: input.price || null,
    amenities: input.amenities,
    additionalAmenities: input.customAmenities || null,
    nearbyPlaces: input.nearbyPlaces || null,
    targetGuestOrBuyer: input.targetAudience || null,
    requestedTone: input.tone,
    requestedLanguages: input.languages,
    maxTitleCharacters: maxTitleChars,
    freshVariationRequested: input.regenerate,
    variationNonce: input.regenerate ? Date.now() : undefined,
  };

  const userPrompt = [
    'Generate optimized real estate / Airbnb listing copy strictly grounded in the following JSON input:',
    JSON.stringify(promptPayload, null, 2),
    input.regenerate
      ? 'Note: The user clicked Regenerate. Offer fresh headline angles and varied opening hooks while staying 100% faithful to the exact facts above.'
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userPrompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: buildResponseSchema(input.languages, maxTitleChars),
        },
      });

      const rawText = (response.text || '').trim();
      const parsed = JSON.parse(rawText);
      const results = {};
      for (const lang of input.languages) {
        if (!parsed[lang]) {
          throw new Error(`Missing language block "${lang}" in model response.`);
        }
        results[lang] = sanitizeLanguageBlock(parsed[lang], maxTitleChars);
      }

      return {
        ok: true,
        maxTitleChars,
        listingType: input.listingType,
        languages: input.languages,
        results,
      };
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || '');
      const status = err?.status || err?.code;
      if (status === 403 || status === 429 || /API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED/i.test(msg)) {
        break;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
  }

  const errMsg = String(lastErr?.message || 'Unable to generate listing copy right now.');
  const status = lastErr?.status || 502;
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(errMsg)) {
    return {
      ok: false,
      statusCode: 429,
      error: 'Gemini API quota reached. Please wait a moment and try again.',
    };
  }
  if (status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|API key/i.test(errMsg)) {
    return {
      ok: false,
      statusCode: 502,
      error: 'Gemini API key is missing or unauthorized. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }

  return {
    ok: false,
    statusCode: 502,
    error: `Generation failed: ${errMsg}`,
  };
}

module.exports = {
  generateListings,
  validateAndNormalizeInput,
};
