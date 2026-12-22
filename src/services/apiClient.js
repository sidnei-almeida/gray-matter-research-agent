export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '';

export const REQUEST_TIMEOUT_MS = 9000;
export const CHAT_TIMEOUT_MS = 90000;
export const RESEARCH_TIMEOUT_MS = 120000;
export const MAX_INPUT_LENGTH = 2000;

export async function fetchWithTimeout(url, options = {}, timeout = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('Request timed out.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function requestJson(url, options = {}, timeout = REQUEST_TIMEOUT_MS) {
  const response = await fetchWithTimeout(url, options, timeout);
  const text = await response.text().catch(() => '');
  let data = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (response.ok) {
        throw new Error('Invalid JSON response.');
      }
    }
  }

  if (!response.ok) {
    const message = data?.detail || data?.error || text || `Status ${response.status}`;
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }

  return data ?? {};
}

export function formatApiError(error) {
  const message = error?.message || 'Unknown error';

  if (error?.status === 404) return 'The research API was not found. Check the deployment.';
  if (error?.status) return message; // the API already sends a readable reason
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return 'Could not reach the lab. Check your connection and try again.';
  }
  if (message.includes('timed out')) return 'The lab took too long to answer. Please try again.';
  return message;
}
