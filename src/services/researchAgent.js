import {
  API_BASE_URL,
  CHAT_TIMEOUT_MS,
  RESEARCH_TIMEOUT_MS,
  formatApiError,
  requestJson,
} from './apiClient';
import { normalizeAgentResponse } from '../utils/agentResponseNormalizer';

export async function checkHealth() {
  try {
    const data = await requestJson(`${API_BASE_URL}/api/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    return { online: true, data };
  } catch (error) {
    return { online: false, error: formatApiError(error) };
  }
}

export async function sendChatMessage(messages) {
  const start = performance.now();

  try {
    const data = await requestJson(
      `${API_BASE_URL}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages }),
      },
      CHAT_TIMEOUT_MS
    );
    const processingTime = (performance.now() - start) / 1000;

    return normalizeAgentResponse(data, processingTime);
  } catch (error) {
    throw new Error(formatApiError(error));
  }
}

/**
 * Deep research mode — single question, richer sources (POST /api/research).
 */
export async function sendResearchMessage(question, { depth = 'deep', maxSources = 8 } = {}) {
  const start = performance.now();

  try {
    const data = await requestJson(
      `${API_BASE_URL}/api/research`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: question.trim(),
          depth,
          max_sources: maxSources,
        }),
      },
      RESEARCH_TIMEOUT_MS
    );

    const processingTime = (performance.now() - start) / 1000;
    const normalized = normalizeAgentResponse(data, processingTime);
    return {
      ...normalized,
      researchDepth: data.depth || depth,
    };
  } catch (error) {
    throw new Error(formatApiError(error));
  }
}
