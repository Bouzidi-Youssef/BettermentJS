// AI client: native fetch against OpenAI-compatible endpoints (Poe / OpenRouter).
// Provider specs, prompt building, JSON response parsing and extraction with retry.

import { ValidationError } from '../../../shared/errors.js';

export const PROVIDER_SPECS = [
  {
    name: 'poe',
    models: ['Assistant'],
    apiKeyEnv: 'POE_API_KEY',
    baseUrl: 'https://api.poe.com/v1',
  },
  {
    name: 'openrouter',
    models: ['meta/muse-ember-1.1:free', '~recursive/flint-latest:free', 'liquid/lfm-3-1.7b:free', 'openrouter/free'],
    apiKeyEnv: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
];

export function resolveModelSpec(model) {
  for (const spec of PROVIDER_SPECS) {
    if (spec.models.includes(model)) return spec;
  }
  throw new ValidationError(`Model '${model}' is not configured.`);
}

export function buildProfilePrompt(text) {
  const validTimezones = [
    'EST', 'EDT', 'CST', 'CDT', 'MST', 'MDT', 'PST', 'PDT', 'AKST', 'AKDT',
    'HST', 'GMT', 'UTC', 'CET', 'CEST', 'EET', 'EEST', 'IST', 'JST', 'AEST', 'AEDT',
  ].join('", "');
  return `
You are an AI assistant that extracts structured data from user-written profile introductions.
Return ONLY a valid, compact JSON object with the following fields (omit any missing fields):
- "timezone": A valid timezone abbreviation from this list ONLY: ["${validTimezones}"]. Infer the most likely abbreviation from user input (e.g., "Central European" -> "CET").
- "habits": A list of strings describing regular actions or hobbies.
- "goals": A list of strings describing user goals or aspirations.
- "category": A dictionary mapping a domain to its sub-domains based on the user's goals and habits. Use only sub-domains from this fixed structure:
  - "health_and_fitness": ["physical_health", "mental_wellness", "nutrition_and_sleep"]
  - "technology_and_computing": ["software_and_web_dev", "emerging_tech_and_ai", "infrastructure_and_security"]
  - "business_and_finance": ["business_strategy", "personal_finance_and_investing", "career_and_economics"]
  - "education_and_learning": ["academic_and_exam_prep", "language_and_communication", "personal_growth"]
  - "creative_arts_and_hobbies": ["arts_and_creation", "performance_and_play", "collection_and_curation"]
  - "lifestyle_community_and_adventure": ["home_and_personal_life", "social_and_community", "travel_and_adventure"]
  - "science_and_research": ["scientific_fields", "research_process_and_tools"]

Do not add comments or explanations.

### User Profile Text:
${String(text).trim()}
`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headers) {
  try {
    const raw = typeof headers?.get === 'function'
      ? headers.get('retry-after')
      : headers?.['retry-after'] ?? headers?.['Retry-After'];
    if (raw === undefined || raw === null || raw === '') return null;
    const seconds = Number(raw);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const at = Date.parse(String(raw));
    return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
  } catch {
    return null;
  }
}

// Ordered fallback chain: the selected model first, then the rest of its
// provider's models, then the other providers' models — keeping only
// candidates we actually hold an API key for.
export function buildProviderCandidates({ model, provider, apiKey, apiKeyForModel }) {
  const primarySpec = provider || resolveModelSpec(model);
  const keyFor = (spec, candidateModel) => {
    if (apiKeyForModel) {
      try {
        const resolved = apiKeyForModel(spec.name, candidateModel);
        if (resolved) return resolved;
      } catch { /* fall through to the explicit key */ }
    }
    return spec === primarySpec && candidateModel === model ? (apiKey || null) : null;
  };
  const seen = new Set();
  const candidates = [];
  const push = (spec, candidateModel) => {
    const id = `${spec.name}:${candidateModel}`;
    if (seen.has(id)) return;
    seen.add(id);
    const key = keyFor(spec, candidateModel);
    if (key) candidates.push({ spec, model: candidateModel, apiKey: key });
  };
  push(primarySpec, model);
  for (const candidateModel of primarySpec.models || []) push(primarySpec, candidateModel);
  for (const spec of PROVIDER_SPECS) {
    for (const candidateModel of spec.models) push(spec, candidateModel);
  }
  return candidates;
}

export async function callProvider({ spec, model, prompt, fetchImpl, apiKey, timeoutMs }) {
  if (!apiKey) {
    throw new ValidationError(`${spec.apiKeyEnv} is not set.`);
  }
  const url = `${spec.baseUrl}/chat/completions`;
  const fetchOptions = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
    }),
  };
  if (timeoutMs && Number.isFinite(timeoutMs) && timeoutMs > 0 && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    fetchOptions.signal = AbortSignal.timeout(timeoutMs);
  }
  const response = await fetchImpl(url, fetchOptions);
  if (!response.ok) {
    const error = new Error(`Provider request failed with status ${response.status}.`);
    error.status = response.status;
    error.retryAfterMs = parseRetryAfterMs(response.headers);
    throw error;
  }
  const data = await response.json();
  const content = data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : null;
  if (typeof content !== 'string') {
    throw new Error('Provider response missing message content.');
  }
  return content;
}

export async function extractProfileData({
  text,
  model,
  provider,
  fetchImpl,
  apiKey,
  apiKeyForModel = null,
  maxAttempts = 3,
  maxTotalAttempts = null,
  timeoutMs,
  minTextLength = 20,
  logger = null,
  sleepImpl = sleep,
  randomImpl = Math.random,
}) {
  const trimmed = String(text).trim();
  if (!trimmed || trimmed.length < Math.max(0, minTextLength || 0)) {
    return null;
  }
  const primarySpec = provider || resolveModelSpec(model);
  const candidates = buildProviderCandidates({ model, provider: primarySpec, apiKey, apiKeyForModel });
  if (!candidates.length) {
    throw new ValidationError(`${primarySpec.apiKeyEnv} is not set.`);
  }
  const prompt = buildProfilePrompt(text);
  const rounds = Math.max(1, Math.floor(maxAttempts) || 1);
  const totalCap = maxTotalAttempts ? Math.max(1, Math.floor(maxTotalAttempts)) : Infinity;
  const deadProviders = new Set(); // 401/403: key unusable for this request
  const deadCandidates = new Set(); // other 4xx: this model is unusable
  let lastError = null;
  let attempts = 0;

  for (let round = 1; round <= rounds; round += 1) {
    for (const candidate of candidates) {
      if (attempts >= totalCap) break;
      const candidateId = `${candidate.spec.name}:${candidate.model}`;
      if (deadProviders.has(candidate.spec.name) || deadCandidates.has(candidateId)) continue;
      attempts += 1;
      try {
        const content = await callProvider({
          spec: candidate.spec,
          model: candidate.model,
          prompt,
          fetchImpl,
          apiKey: candidate.apiKey,
          timeoutMs,
        });
        const parsed = parseAiResponse(content);
        if (candidate !== candidates[0]) {
          logger?.info?.(`Profile parsed via fallback model ${candidate.model} (${candidate.spec.name}).`);
        }
        return parsed;
      } catch (error) {
        lastError = error;
        const status = error?.status;
        if (status === 401 || status === 403) {
          deadProviders.add(candidate.spec.name);
        } else if (status && status >= 400 && status < 500 && status !== 429) {
          deadCandidates.add(candidateId);
        }
      }
    }
    if (attempts >= totalCap || round >= rounds) break;
    const exponential = Math.min(8000, 1000 * (2 ** (round - 1)));
    let delay = exponential + Math.floor((randomImpl?.() || 0) * 250);
    if (lastError?.retryAfterMs) {
      delay = Math.max(delay, Math.min(lastError.retryAfterMs, 30000));
    }
    await sleepImpl(delay);
  }
  throw lastError || new Error('Profile extraction failed.');
}

const TIMEZONE_ABBREVS = [
  'EST', 'EDT', 'CST', 'CDT', 'MST', 'MDT', 'PST', 'PDT', 'AKST', 'AKDT',
  'HST', 'GMT', 'UTC', 'CET', 'CEST', 'EET', 'EEST', 'IST', 'JST', 'AEST', 'AEDT',
];

const CATEGORY_STRUCTURE = {
  health_and_fitness: ['physical_health', 'mental_wellness', 'nutrition_and_sleep'],
  technology_and_computing: ['software_and_web_dev', 'emerging_tech_and_ai', 'infrastructure_and_security'],
  business_and_finance: ['business_strategy', 'personal_finance_and_investing', 'career_and_economics'],
  education_and_learning: ['academic_and_exam_prep', 'language_and_communication', 'personal_growth'],
  creative_arts_and_hobbies: ['arts_and_creation', 'performance_and_play', 'collection_and_curation'],
  lifestyle_community_and_adventure: ['home_and_personal_life', 'social_and_community', 'travel_and_adventure'],
  science_and_research: ['scientific_fields', 'research_process_and_tools'],
};

function isPlainObjectValue(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseAiResponse(raw) {
  const cleaned = String(raw).replace(/```json\n?|```/g, '').trim();
  const data = JSON.parse(cleaned);
  if (!isPlainObjectValue(data)) {
    throw new ValidationError('AI response was not a valid JSON object.');
  }
  const result = {};
  for (const key of ['timezone', 'habits', 'goals', 'category']) {
    if (data[key] !== undefined && data[key] !== null && data[key] !== false) {
      result[key] = data[key];
    }
  }
  if (typeof result.timezone === 'string' && TIMEZONE_ABBREVS.includes(result.timezone)) {
    // keep valid timezone
  } else if (result.timezone !== undefined) {
    delete result.timezone;
  }
  for (const key of ['habits', 'goals']) {
    if (Array.isArray(result[key])) {
      const cleanedList = result[key].filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
      if (cleanedList.length > 0) result[key] = cleanedList;
      else delete result[key];
    } else if (result[key] !== undefined) {
      delete result[key];
    }
  }
  if (isPlainObjectValue(result.category)) {
    const cleanedCategory = {};
    for (const [domain, subs] of Object.entries(result.category)) {
      if (!Array.isArray(subs)) continue;
      const allowedSubs = CATEGORY_STRUCTURE[domain] || [];
      const kept = subs.filter((sub) => allowedSubs.includes(sub));
      if (kept.length > 0) cleanedCategory[domain] = kept;
    }
    if (Object.keys(cleanedCategory).length > 0) {
      result.category = cleanedCategory;
    } else {
      delete result.category;
    }
  } else if (result.category !== undefined) {
    delete result.category;
  }
  return result;
}
