/** Tool implementations and multi-tool execution. */

import { all, create } from 'mathjs';

import {
  resolveArxivTopic,
  searchScientificPapersStructured,
  wantsRecentPapers,
} from './arxivSearch.js';
import { mentionsRecency } from './router.js';
import { searchWeb } from './webSearch.js';
import { lookupWikipedia } from './wikipedia.js';

const TOOL_LABELS = {
  arxiv: 'arXiv',
  wikipedia: 'Wikipedia',
  web_search: 'Web search',
  calculator: 'Calculator',
};

export function makeEvidence(fields) {
  return {
    title: '',
    url: '',
    source_type: 'web',
    snippet: '',
    relevance_score: 0,
    used_in_answer: false,
    metadata: {},
    ...fields,
  };
}

// --- Individual tools ---

const MAX_EXPRESSION_CHARS = 300;
const math = create(all);
const evaluate = math.evaluate;

// Expressions come from users and the LLM; see mathjs.org/docs/expressions/security.html
const blocked = (name) => () => {
  throw new Error(`Function ${name} is disabled`);
};
math.import(
  Object.fromEntries(
    ['import', 'createUnit', 'evaluate', 'parse', 'simplify', 'derivative', 'resolve', 'reviver'].map(
      (name) => [name, blocked(name)]
    )
  ),
  { override: true }
);

/** Evaluates an expression; throws when it is not valid math. */
export function calculator(expression) {
  const text = String(expression).trim();
  if (!text || text.length > MAX_EXPRESSION_CHARS) throw new Error('Unsupported expression');

  const normalized = text
    // `log` is base-10 and `ln` is natural log.
    .replace(/\b(log10|log|ln)\b/g, (match) => (match === 'ln' ? 'log' : 'log10'))
    .replace(/(\d+(?:\.\d+)?)\s*%\s*(?:of|de)\s+/gi, '($1/100) * ');

  const result = evaluate(normalized);
  if (result === undefined || typeof result === 'function') throw new Error('No numeric result');
  return math.format(result, { precision: 12 });
}

export function extractCalcExpression(query) {
  const patterns = [
    /(?:calculate|compute|eval(?:uate)?)\s+(.+)/i,
    /(?:what is|how much is|quanto (?:é|e))\s+(\d[\d\s+\-*/().^%]*(?:(?:of|de)\s+[\d.]+)?)/i,
  ];
  for (const pattern of patterns) {
    const match = String(query).match(pattern);
    if (match?.[1]) return match[1].trim().replace(/[?.]+$/, '');
  }

  const matches = String(query).match(/[\d+\-*/().^\s]+/g) || [];
  if (matches.length && ['+', '-', '*', '/', '='].some((c) => query.includes(c))) {
    return matches.reduce((a, b) => (b.length > a.length ? b : a)).trim();
  }
  return null;
}

export function runCalculator(query, expression = '') {
  const expr = expression || extractCalcExpression(query) || query;
  const result = calculator(expr);
  return makeEvidence({
    title: `Calculation: ${expr}`,
    source_type: 'calculation',
    snippet: result,
    relevance_score: 1.0,
    metadata: { expression: expr, result },
  });
}

export async function runWikipedia(query) {
  const article = await lookupWikipedia(query);
  if (!article) return [];

  return [
    makeEvidence({
      title: `Wikipedia: ${article.title}`,
      url: article.url,
      source_type: 'wikipedia',
      snippet: article.summary.slice(0, 1500),
      relevance_score: 0.75,
    }),
  ];
}

export async function runWeb(query) {
  const { results, provider } = await searchWeb(query, 5);

  return results.map((r, i) =>
    makeEvidence({
      title: r.title || `Web result ${i + 1}`,
      url: r.url,
      source_type: 'web',
      snippet: String(r.snippet || '').slice(0, 800),
      relevance_score: Math.max(0.5, 0.85 - i * 0.1),
      metadata: { provider },
    })
  );
}

export async function runArxiv(query, { userQuery = null, depth = 'standard', recentOnly = false } = {}) {
  // Without the classifier, the topic has to be extracted from the raw message.
  const topic = userQuery ? resolveArxivTopic(userQuery, query) : query;

  const structured = await searchScientificPapersStructured(topic, {
    maxPapers: depth === 'deep' ? 5 : 3,
    recentOnly: recentOnly || wantsRecentPapers(userQuery || query),
  });

  const papers = structured?.papers || [];
  const evidence = papers.map((paper) =>
    makeEvidence({
      title: paper.title || '',
      url: paper.url || '',
      source_type: 'arxiv',
      snippet: String(paper.summary || ''),
      relevance_score: Math.min(1.0, 0.5 + (paper.relevanceScore || 0) / 40),
      metadata: {
        authors: paper.authors,
        year: paper.year,
        categories: paper.categories,
        whyItMatches: paper.whyItMatches,
        pdfUrl: paper.pdfUrl,
      },
    })
  );

  return { structured, papers, evidence };
}

// --- Orchestration ---

/** Runs the selected tools in parallel; one failing tool never fails the request. */
export async function executeTools(state) {
  const { intent } = state;
  const query = intent.query_rewrite || state.user_query;
  const tools = new Set(intent.tools_required);

  // Deep research always combines the literature with the live web.
  if (state.depth === 'deep' && intent.intent !== 'calculation') {
    tools.add('arxiv').add('web_search');
  }

  const runners = {
    calculator: async () => [runCalculator(state.user_query, intent.calc_expression)],
    wikipedia: () => runWikipedia(intent.topic || query),
    web_search: () => runWeb(query),
    arxiv: async () => {
      const { structured, papers, evidence } = await runArxiv(query, {
        userQuery: intent.from_llm ? null : state.user_query,
        depth: state.depth,
        recentOnly: mentionsRecency(state.user_query) || mentionsRecency(query),
      });
      state.paper_search = structured;
      state.papers = papers;
      return evidence;
    },
  };
  const labels = { arxiv: 'search_scientific_papers' };

  const collect = async (names) => {
    await Promise.all(
      names.map(async (name) => {
        state.tools_used.push(labels[name] || name);
        try {
          const found = await runners[name]();
          state.evidence.push(...found);
          if (!found.length) state.limitations.push(`${TOOL_LABELS[name]} returned no relevant results.`);
        } catch (error) {
          console.warn(`Tool ${name} failed:`, error.message);
          state.limitations.push(`${TOOL_LABELS[name]} failed for this question.`);
        }
      })
    );
  };

  await collect([...tools]);

  // A research question with nothing found gets one more chance on the web.
  if (tools.size && !state.evidence.length && !tools.has('web_search') && !tools.has('calculator')) {
    await collect(['web_search']);
  }

  return state;
}
