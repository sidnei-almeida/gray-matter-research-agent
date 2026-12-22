/** Answer synthesis from ranked evidence. */

import { formatEvidenceForLlm } from './evidence.js';
import { chatComplete } from './llm.js';
import { buildSystemPrompt, formatMessagesForLlm } from './messages.js';
import { SYNTHESIS_INSTRUCTION } from './prompts.js';

export async function synthesizeAnswer(state) {
  const synthesisPrompt = `${SYNTHESIS_INSTRUCTION}

Today's date: ${new Date().toISOString().slice(0, 10)}

${formatEvidenceForLlm(state.evidence)}

User question: ${state.user_query}`;

  try {
    state.answer = await chatComplete(
      formatMessagesForLlm(buildSystemPrompt(), state.conversation_history, synthesisPrompt)
    );
  } catch (error) {
    // Raw sources are still useful; with none there is nothing to show, so let
    // the handler report a real error.
    if (!state.evidence.length) throw error;
    state.answer = evidenceSummary(state);
    state.degraded = true;
    state.limitations.push('The language model is unavailable; showing raw sources instead of an answer.');
  }

  return state;
}

function evidenceSummary(state) {
  const calc = state.evidence.find((e) => e.source_type === 'calculation');
  if (calc) return `${calc.metadata.expression} = **${calc.snippet}**`;

  const items = state.evidence.map(
    (e, i) => `${i + 1}. **${e.title}** [${i + 1}]\n\n   ${String(e.snippet).slice(0, 280)}`
  );
  return ['The language model is unavailable right now. These are the sources I found:', ...items].join('\n\n');
}
