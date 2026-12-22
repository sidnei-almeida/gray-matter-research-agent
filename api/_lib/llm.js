/**
 * Groq chat completions over plain fetch, with model fallback.
 *
 * Groq retires models on short notice, and each model has its own rate limit.
 * A retired, throttled or failing model therefore falls through to the next one
 * instead of taking the whole agent down.
 */

const GROQ_BASE = 'https://api.groq.com/openai/v1';
const LLM_TIMEOUT_MS = Number(process.env.GROQ_TIMEOUT_MS || 30000);
const HEALTH_TTL_MS = 5 * 60 * 1000;

const LARGE = 'openai/gpt-oss-120b';
const SMALL = 'openai/gpt-oss-20b';

export class LlmUnavailableError extends Error {
  constructor(message, { rateLimited = false } = {}) {
    super(message);
    this.name = 'LlmUnavailableError';
    this.rateLimited = rateLimited;
  }
}

export function hasApiKey() {
  return Boolean(process.env.GROQ_API_KEY);
}

/** `smart` writes answers; `fast` classifies. Each falls back to the other's model. */
export function modelChain(tier = 'smart') {
  const base = tier === 'fast' ? [SMALL, LARGE] : [process.env.GROQ_MODEL, LARGE, SMALL];
  return [...new Set(base.filter(Boolean))];
}

async function groqFetch(path, init = {}, timeoutMs = LLM_TIMEOUT_MS) {
  const base = process.env.GROQ_BASE_URL || GROQ_BASE;
  return fetch(`${base}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Runs one request against each model in turn; returns the first usable message. */
export async function complete(messages, options = {}) {
  if (!hasApiKey()) throw new LlmUnavailableError('GROQ_API_KEY is not configured.');

  const {
    tier = 'smart',
    temperature = 0.2,
    maxTokens = 2048,
    schema = null,
    extra = {},
    models = modelChain(tier),
    accept = (message) => Boolean(String(message?.content ?? '').trim()),
  } = options;

  const failures = [];
  let rateLimited = false;

  for (const model of models) {
    const body = {
      model,
      messages,
      temperature,
      // Reasoning tokens count against this budget, so keep effort low.
      max_completion_tokens: maxTokens,
      ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
      ...(schema
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'result', strict: true, schema },
            },
          }
        : {}),
      ...extra,
    };

    try {
      const response = await groqFetch('/chat/completions', {
        method: 'POST',
        body: JSON.stringify(body),
      });

      if (response.ok) {
        const message = (await response.json())?.choices?.[0]?.message;
        if (accept(message)) return { message, model };
        failures.push(`${model}: empty response`);
        continue;
      }

      const detail = (await response.text().catch(() => '')).slice(0, 200);
      if (response.status === 429) rateLimited = true;
      failures.push(`${model}: ${response.status} ${detail}`);
      if (response.status === 401) break; // a bad key fails for every model
    } catch (error) {
      failures.push(`${model}: ${error.message}`);
    }
  }

  const error = new LlmUnavailableError(failures.join(' | '), { rateLimited });
  console.error('Groq unavailable:', error.message);
  throw error;
}

/** @returns {Promise<string>} assistant text */
export async function chatComplete(messages, options = {}) {
  const { message } = await complete(messages, options);
  return String(message.content).trim();
}

/** @returns {Promise<object>} parsed object matching `schema` */
export async function chatJson(messages, schema, options = {}) {
  return JSON.parse(await chatComplete(messages, { ...options, schema }));
}

let healthCache = null;

/** Confirms that the key works and a configured model still exists. Uses no tokens. */
export async function checkLlm() {
  if (!hasApiKey()) return { ready: false, model: null, reason: 'GROQ_API_KEY is not configured' };
  if (healthCache && Date.now() - healthCache.at < HEALTH_TTL_MS) return healthCache.value;

  let value;
  try {
    const response = await groqFetch('/models', {}, 5000);
    if (!response.ok) {
      value = { ready: false, model: null, reason: `Groq returned ${response.status}` };
    } else {
      const available = new Set(((await response.json())?.data || []).map((m) => m.id));
      const model = modelChain('smart').find((id) => available.has(id)) || null;
      value = { ready: Boolean(model), model, reason: model ? null : 'No configured model is available' };
    }
  } catch {
    value = { ready: false, model: null, reason: 'Groq is unreachable' };
  }

  if (value.ready) healthCache = { at: Date.now(), value };
  return value;
}
