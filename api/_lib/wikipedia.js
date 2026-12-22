/**
 * Wikipedia introductions via the MediaWiki API.
 */

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const WIKI_TIMEOUT_MS = Number(process.env.WIKIPEDIA_TIMEOUT_MS || 8000);

const HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'GrayMatterResearchAgent/3.0 (+https://github.com/sidnei-almeida)',
};

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WIKI_TIMEOUT_MS);
  try {
    return await fetch(url, { headers: HEADERS, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Strip leading interrogatives so "what is CRISPR?" resolves to "CRISPR". */
function extractTopic(message) {
  const text = String(message || '').trim();
  const patterns = [
    /(?:what is|what are|explain|define|describe|tell me about|who is|who was)\s+(.+)/i,
    /wikipedia\s+(?:about\s+)?(.+)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim().replace(/\?+$/, '');
  }

  return text.replace(/\?+$/, '');
}

async function query(params) {
  const search = new URLSearchParams({
    action: 'query',
    prop: 'extracts|info|pageprops',
    exintro: '1',
    explaintext: '1',
    inprop: 'url',
    redirects: '1',
    format: 'json',
    formatversion: '2',
    ...params,
  });
  const response = await fetchWithTimeout(`${WIKI_API}?${search}`);
  if (!response.ok) throw new Error(`Wikipedia returned ${response.status}`);

  const page = (await response.json())?.query?.pages?.[0];
  if (!page?.extract || page.missing || 'disambiguation' in (page.pageprops || {})) return null;
  return { title: page.title, summary: page.extract, url: page.fullurl };
}

/**
 * Exact title first, then full-text search.
 * @returns {Promise<{title: string, summary: string, url: string}|null>}
 */
export async function lookupWikipedia(message) {
  const topic = extractTopic(message);
  if (!topic) return null;

  return (
    (await query({ titles: topic })) ||
    query({ generator: 'search', gsrsearch: topic, gsrlimit: '1' })
  );
}
