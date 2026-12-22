/** Intent classification — LLM with heuristic fallback and tooling-aware overrides. */

import { chatJson } from './llm.js';
import { extractPaperTopic, isValidPaperTopic } from './arxivSearch.js';

export const INTENTS = [
  'concept_explanation',
  'paper_search',
  'web_research',
  'technology_discovery',
  'tool_comparison',
  'calculation',
  'comparative_research',
  'mixed_research',
  'general_chat',
];

export const TOOL_NAMES = ['arxiv', 'wikipedia', 'web_search', 'calculator'];

// Domain signals for RAG / vector DB / tooling questions (not academic paper search).
const TOOLING_DOMAIN_KEYWORDS = [
  'faiss', 'vector database', 'vector databases', 'vector store', 'vector db',
  'vector dbs', 'embeddings', 'embedding model', 'semantic search',
  'retrieval augmented', 'retrieval-augmented', 'chroma', 'qdrant', 'milvus',
  'weaviate', 'pinecone', 'lancedb', 'pgvector', 'elasticsearch vector',
  'opensearch vector', 'vespa', 'vectorizing', 'vectorization', 'vectorisation',
  'similarity search', 'ann index', 'hnsw',
];

const TOOLING_ACTION_KEYWORDS = [
  'alternative', 'alternatives', 'replace', 'replaces', 'replacing',
  'replacement', 'best ', ' tool', 'tools ', 'library', 'libraries',
  'framework', 'platform', 'database', 'databases', 'production', 'deploy',
  'deployment', 'stack', 'new technology', 'new stack',
];

const PAPER_EXPLICIT_KEYWORDS = [
  'paper', 'papers', 'arxiv', 'artigo', 'research paper',
  'scientific literature', 'publication', 'publications', 'research article',
  'peer-reviewed', 'find studies', 'find papers', 'recent papers',
];

const COMPARE_KEYWORDS = ['compare', 'versus', ' vs ', ' vs.', 'difference between', 'contrast'];

const RECENT_KEYWORDS = ['latest', 'recent', 'current', 'new', 'newest', '202\\d'];

export function mentionsRecency(text) {
  return new RegExp(`\\b(${RECENT_KEYWORDS.join('|')})\\b`, 'i').test(String(text || ''));
}

const EXPLAIN_KEYWORDS = ['what is', 'who is', 'explain', 'define', 'tell me about', 'how does'];

const CLASSIFIER_PROMPT = `You route questions for a research agent (science and technology).
Use the conversation to resolve references such as "it" or "the second paper".

Fields:
- tools_required: the tools needed to answer well. Empty for greetings, small talk and
  questions about the conversation itself.
- search_query: a short, self-contained English search query with references resolved.
- topic: the main subject in English, as an encyclopedia title (e.g. "CRISPR").
- calc_expression: for calculations, one math.js expression (e.g. "0.15 * 2340"), else "".
- language: language of the user's message.
- needs_clarification: true only if the question cannot be researched at all. Prefer a
  reasonable interpretation. Write clarification_question in the user's language.

Routing:
1. Tools, libraries, platforms, vector databases, comparisons -> web_search.
2. Papers, studies, scientific literature -> arxiv.
3. "What is X" / explain / define -> wikipedia, plus web_search for current details.
4. News, recent events, people in office, prices, anything after 2024 -> web_search.
5. Arithmetic -> calculator only.`;

const CLASSIFIER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'intent', 'tools_required', 'search_query', 'topic', 'calc_expression',
    'language', 'needs_clarification', 'clarification_question',
  ],
  properties: {
    intent: { type: 'string', enum: INTENTS },
    tools_required: { type: 'array', items: { type: 'string', enum: TOOL_NAMES } },
    search_query: { type: 'string' },
    topic: { type: 'string' },
    calc_expression: { type: 'string' },
    language: { type: 'string', enum: ['en', 'pt', 'es', 'other'] },
    needs_clarification: { type: 'boolean' },
    clarification_question: { type: 'string' },
  },
};

/** @returns {object} a fresh IntentResult */
export function makeIntent(fields = {}) {
  return {
    intent: 'general_chat',
    tools_required: [],
    tools_optional: [],
    needs_clarification: false,
    clarification_question: '',
    research_depth: 'standard',
    query_rewrite: '',
    topic: '',
    calc_expression: '',
    language: 'en',
    from_llm: false,
    reason: '',
    ...fields,
  };
}

export function isExplicitPaperRequest(query) {
  const q = String(query || '').toLowerCase();
  if (PAPER_EXPLICIT_KEYWORDS.some((kw) => q.includes(kw))) return true;
  return Boolean(extractPaperTopic(query));
}

function hasRagKeyword(query) {
  return /\brag\b/i.test(String(query || ''));
}

export function isToolingDomainQuery(query) {
  const q = String(query || '').toLowerCase();
  if (hasRagKeyword(query)) return true;
  if (TOOLING_DOMAIN_KEYWORDS.some((kw) => q.includes(kw))) return true;
  if (q.includes('vector') && ['database', 'store', 'db', 'search', 'index'].some((w) => q.includes(w))) {
    return true;
  }
  return false;
}

export function isToolingActionQuery(query) {
  const q = String(query || '').toLowerCase();
  return TOOLING_ACTION_KEYWORDS.some((kw) => q.includes(kw));
}

/** Technology discovery / vector DB / RAG stack questions — web-first, not arXiv-first. */
export function isToolingQuery(query) {
  if (!isToolingDomainQuery(query)) return false;
  const q = String(query || '').toLowerCase();
  if (isToolingActionQuery(query)) return true;
  if (mentionsRecency(q)) return true;
  return q.includes('technology') || q.includes('technologies');
}

export function isToolComparisonQuery(query) {
  const q = String(query || '').toLowerCase();
  if (!COMPARE_KEYWORDS.some((kw) => q.includes(kw))) return false;
  return (
    isToolingDomainQuery(query) ||
    ['database', 'vector', 'library', 'framework', 'tool', 'stack'].some((w) => q.includes(w))
  );
}

export function isToolingIntent(intent) {
  return ['technology_discovery', 'tool_comparison', 'web_research'].includes(intent);
}

function normalizeTools(tools) {
  const seen = new Set();
  const out = [];
  for (const t of tools || []) {
    if (TOOL_NAMES.includes(t) && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

/** Ensure web_search is required first; demote arxiv to optional unless explicit papers. */
function webFirstTools(required, optional = []) {
  let req = normalizeTools(required);
  const opt = normalizeTools(optional);

  if (req.includes('arxiv')) {
    req = req.filter((t) => t !== 'arxiv');
    if (!opt.includes('arxiv')) opt.push('arxiv');
  }

  if (!req.includes('web_search')) req.unshift('web_search');
  if (!req.includes('wikipedia') && !opt.includes('wikipedia')) opt.unshift('wikipedia');

  return [req, opt];
}

/** Post-process classifier/heuristic output for consistent tooling vs paper routing. */
export function applyRoutingOverrides(result, query) {
  const q = String(query || '').toLowerCase();

  if (isExplicitPaperRequest(query)) {
    const tools = [...result.tools_required];
    if (!tools.includes('arxiv')) tools.unshift('arxiv');
    if (mentionsRecency(q) && !tools.includes('web_search')) {
      tools.push('web_search');
    }
    // The classifier's query is already in English, which arXiv needs.
    const topic = result.from_llm
      ? result.query_rewrite
      : extractPaperTopic(query) || result.query_rewrite || query;
    result.intent = tools.length > 1 ? 'mixed_research' : 'paper_search';
    result.tools_required = normalizeTools(tools);
    result.tools_optional = normalizeTools(result.tools_optional);
    if (isValidPaperTopic(topic)) result.query_rewrite = topic;
    return result;
  }

  if (isToolComparisonQuery(query)) {
    const [req, opt] = webFirstTools(['web_search']);
    result.intent = 'tool_comparison';
    result.tools_required = req;
    result.tools_optional = opt;
    result.needs_clarification = false;
    result.clarification_question = '';
    return result;
  }

  if (isToolingQuery(query)) {
    const [req, opt] = webFirstTools(['web_search']);
    result.intent = isToolComparisonQuery(query) ? 'tool_comparison' : 'technology_discovery';
    result.tools_required = req;
    result.tools_optional = opt;
    result.needs_clarification = false;
    result.clarification_question = '';
    return result;
  }

  // Demote arxiv-only misroutes when the query is clearly tooling-related
  if (['paper_search', 'mixed_research'].includes(result.intent) && isToolingDomainQuery(query)) {
    if (!isExplicitPaperRequest(query)) {
      const [req, opt] = webFirstTools(result.tools_required, result.tools_optional);
      result.intent = 'technology_discovery';
      result.tools_required = req;
      result.tools_optional = opt;
      result.needs_clarification = false;
      result.clarification_question = '';
    }
  }

  if (['technology_discovery', 'tool_comparison', 'web_research'].includes(result.intent)) {
    const [req, opt] = webFirstTools(result.tools_required, result.tools_optional);
    result.tools_required = req;
    result.tools_optional = opt;
  }

  return result;
}

function heuristicClassify(query, depth = 'standard') {
  const q = String(query || '').toLowerCase().trim();

  const looksMathy =
    /\b(calculate|compute|sqrt|sin|cos)\b/.test(q) ||
    /\d\s*[+*/^]\s*\(?\d/.test(q) ||
    /\d\s+-\s+\d/.test(q) ||
    /\d\s*%\s*(of|de)\s*\d/.test(q);

  if (looksMathy) {
    return makeIntent({
      intent: 'calculation',
      tools_required: ['calculator'],
      research_depth: depth,
      query_rewrite: query,
      reason: 'Mathematical expression detected.',
    });
  }

  if (isExplicitPaperRequest(query)) {
    const tools = ['arxiv'];
    if (mentionsRecency(q)) tools.push('web_search');
    const topic = extractPaperTopic(query) || query;
    return applyRoutingOverrides(
      makeIntent({
        intent: tools.length > 1 ? 'mixed_research' : 'paper_search',
        tools_required: tools,
        research_depth: depth === 'deep' ? 'deep' : depth,
        query_rewrite: topic,
        reason: 'Explicit paper or arXiv request.',
      }),
      query
    );
  }

  if (EXPLAIN_KEYWORDS.some((kw) => q.includes(kw)) && !isToolComparisonQuery(query)) {
    return applyRoutingOverrides(
      makeIntent({
        intent: 'concept_explanation',
        tools_required: ['wikipedia'],
        tools_optional: isToolingDomainQuery(query) ? ['web_search'] : [],
        research_depth: depth,
        query_rewrite: query,
        reason: 'Explanation or definition request.',
      }),
      query
    );
  }

  if (isToolComparisonQuery(query)) {
    const [req, opt] = webFirstTools(['web_search']);
    return makeIntent({
      intent: 'tool_comparison',
      tools_required: req,
      tools_optional: opt,
      research_depth: depth,
      query_rewrite: query,
      reason: 'Tool or platform comparison detected.',
    });
  }

  if (isToolingQuery(query)) {
    const [req, opt] = webFirstTools(['web_search']);
    return makeIntent({
      intent: 'technology_discovery',
      tools_required: req,
      tools_optional: opt,
      research_depth: depth,
      query_rewrite: query,
      reason: 'Technology or vector/RAG tooling discovery query.',
    });
  }

  if (COMPARE_KEYWORDS.some((kw) => q.includes(kw))) {
    return applyRoutingOverrides(
      makeIntent({
        intent: 'comparative_research',
        tools_required: ['web_search', 'wikipedia'],
        tools_optional: ['arxiv'],
        research_depth: depth,
        query_rewrite: query,
        reason: 'General comparison (non-tooling-specific).',
      }),
      query
    );
  }

  if (mentionsRecency(q)) {
    const tools = ['web_search'];
    if (['agent', 'llm', 'model'].some((kw) => q.includes(kw)) && !isToolingDomainQuery(query)) {
      tools.push('arxiv');
    }
    return applyRoutingOverrides(
      makeIntent({
        intent: tools.includes('arxiv') ? 'mixed_research' : 'web_research',
        tools_required: tools,
        research_depth: depth,
        query_rewrite: query,
        reason: 'Recency-focused query; web first unless academic papers requested.',
      }),
      query
    );
  }

  return makeIntent({
    intent: 'general_chat',
    tools_required: [],
    research_depth: depth,
    query_rewrite: query,
    reason: 'No specialized tools required.',
  });
}

/** LLM classification with a keyword fallback and routing overrides. */
export async function classifyIntent(query, depth = 'standard', history = []) {
  try {
    const context = history
      .slice(-4)
      .map((m) => `${m.role}: ${m.content.slice(0, 500)}`)
      .join('\n');

    const data = await chatJson(
      [
        { role: 'system', content: CLASSIFIER_PROMPT },
        { role: 'user', content: `Conversation so far:\n${context || '(none)'}\n\nNew message:\n${query}` },
      ],
      CLASSIFIER_SCHEMA,
      { tier: 'fast', temperature: 0, maxTokens: 1024 }
    );

    const result = makeIntent({
      intent: data.intent,
      tools_required: normalizeTools(data.tools_required),
      needs_clarification: data.needs_clarification && Boolean(data.clarification_question),
      clarification_question: data.clarification_question,
      research_depth: depth,
      query_rewrite: data.search_query.trim() || query,
      topic: data.topic.trim(),
      calc_expression: data.calc_expression.trim(),
      language: data.language,
      from_llm: true,
    });

    // Small talk and arithmetic need no keyword overrides.
    if (!result.tools_required.length || result.intent === 'calculation') return result;
    return applyRoutingOverrides(result, query);
  } catch (error) {
    console.warn('Intent classifier failed, using keywords:', error.message);
    return heuristicClassify(query, depth);
  }
}
