/** Evidence ranking, prompt formatting, citation handling and support scoring. */

/** Sort evidence by relevance, dedupe by URL/title and cap to max_sources. */
export function rankEvidence(state) {
  const sorted = [...state.evidence].sort((a, b) => b.relevance_score - a.relevance_score);

  const seen = new Set();
  const deduped = [];
  for (const item of sorted) {
    const key = item.url || item.title;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  state.evidence = deduped.slice(0, state.max_sources);
  return state;
}

export function formatEvidenceForLlm(evidence) {
  if (!evidence.length) return 'No external evidence retrieved.';

  const lines = ['Evidence items (cite by number, ONLY these):'];
  evidence.forEach((item, i) => {
    lines.push(`\n[${i + 1}] type=${item.source_type}`);
    lines.push(`Title: ${item.title}`);
    if (item.metadata?.year) lines.push(`Year: ${item.metadata.year}`);
    if (item.url) lines.push(`URL: ${item.url}`);
    lines.push(`Content: ${String(item.snippet).slice(0, 1000)}`);
  });
  return lines.join('\n');
}

function normalizeUrl(url) {
  return String(url)
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, '')
    .replace(/(arxiv\.org\/)(?:pdf|abs)\/(\d{4}\.\d{4,5})(?:v\d+)?/, '$1$2')
    .replace(/[.,;]+$/, '')
    .replace(/\/$/, '');
}

/**
 * Turns `[n]` markers into links, and removes citations and URLs that no
 * retrieved source backs. Marks the sources that were actually cited.
 */
export function resolveCitations(state) {
  const known = new Set(state.evidence.filter((e) => e.url).map((e) => normalizeUrl(e.url)));
  let removed = 0;

  // URLs first, so the links added below are not re-checked.
  let answer = String(state.answer)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, text, url) => {
      if (known.has(normalizeUrl(url))) return match;
      removed += 1;
      return text;
    })
    .replace(/(?<!\]\()https?:\/\/[^\s)\]>]+/g, (url) => {
      if (known.has(normalizeUrl(url))) return url;
      removed += 1;
      return '';
    });

  answer = answer.replace(/[[【](\d{1,2}(?:\s*,\s*\d{1,2})*)(?:†[^\]】]*)?[\]】](?!\()/g, (_, list) =>
    list
      .split(',')
      .map((raw) => {
        const n = Number(raw);
        const item = state.evidence[n - 1];
        if (!item) {
          removed += 1;
          return '';
        }
        item.used_in_answer = true;
        return item.url ? `[\\[${n}\\]](${item.url})` : `\\[${n}\\]`;
      })
      .join('')
  );

  for (const item of state.evidence) {
    if (item.url && answer.includes(item.url)) item.used_in_answer = true;
  }

  if (removed) {
    state.limitations.push(`Removed ${removed} citation(s) that no retrieved source supports.`);
  }
  state.answer = answer.trim();
  return state;
}

/**
 * How well the retrieved sources support the answer (0-1), or null when the
 * question needed no research. It is a coverage heuristic, not a probability.
 */
export function computeConfidence(state) {
  const intent = state.intent?.intent;
  if (intent === 'calculation' && state.evidence.some((e) => e.source_type === 'calculation')) return 1;
  if (!state.tools_used.length) return null;

  const cited = state.evidence.filter((e) => e.used_in_answer);
  if (!cited.length) return 0.25;

  const types = new Set(cited.map((e) => e.source_type)).size;
  const score = 0.45 + Math.min(cited.length, 4) * 0.1 + (types > 1 ? 0.1 : 0);
  return Math.round(score * 100) / 100;
}
