import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { invokeAgent } from '../api/_lib/agent.js';
import { resolveCitations } from '../api/_lib/evidence.js';
import { chatComplete, LlmUnavailableError } from '../api/_lib/llm.js';
import { extractConversation, formatMessagesForLlm } from '../api/_lib/messages.js';
import { calculator, extractCalcExpression } from '../api/_lib/tools.js';

const realFetch = globalThis.fetch;
const reply = (content) => Response.json({ choices: [{ message: { content } }] });

beforeEach(() => {
  process.env.GROQ_API_KEY = 'test';
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('falls back when a model is retired', async () => {
  const tried = [];
  globalThis.fetch = async (_, init) => {
    const { model } = JSON.parse(init.body);
    tried.push(model);
    return tried.length === 1 ? new Response('model_not_found', { status: 404 }) : reply('ok');
  };
  assert.equal(await chatComplete([{ role: 'user', content: 'hi' }]), 'ok');
  assert.equal(new Set(tried).size, 2);
});

test('throws, and flags rate limits, when every model fails', async () => {
  globalThis.fetch = async () => new Response('slow down', { status: 429 });
  await assert.rejects(
    chatComplete([{ role: 'user', content: 'hi' }]),
    (e) => e instanceof LlmUnavailableError && e.rateLimited
  );
});

test('greeting with no working model is an error, not a fake answer', async () => {
  globalThis.fetch = async () => new Response('gone', { status: 404 });
  await assert.rejects(invokeAgent({ messages: [{ role: 'user', content: 'oi' }] }), LlmUnavailableError);
});

test('arithmetic still works without a model', async () => {
  globalThis.fetch = async () => new Response('gone', { status: 404 });
  const result = await invokeAgent({ messages: [{ role: 'user', content: 'What is 15% of 2340?' }] });
  assert.match(result.answer, /351/);
  assert.equal(result.degraded, true);
});

test('evidence and instructions are never truncated', () => {
  const prompt = `${'x'.repeat(12000)}END`;
  assert.ok(formatMessagesForLlm('s', [], prompt).at(-1).content.endsWith('END'));
});

test('ordinary words are not dropped as UI noise', () => {
  assert.equal(
    extractConversation([{ role: 'user', content: 'How do I build a sidebar?' }]).query,
    'How do I build a sidebar?'
  );
});

test('citations: links real ones, removes invented ones', () => {
  const state = {
    answer: 'A [1], B【2†L1】, C [7], see https://fake.example/x',
    evidence: [
      { title: 'One', url: 'https://one.example/a' },
      { title: 'Two', url: 'https://two.example/b' },
    ],
    limitations: [],
  };
  resolveCitations(state);
  assert.match(state.answer, /one\.example/);
  assert.match(state.answer, /two\.example/);
  assert.doesNotMatch(state.answer, /fake|7/);
  assert.equal(state.limitations.length, 1);
});

test('calculator handles percentages and blocks unsafe functions', () => {
  assert.equal(calculator(extractCalcExpression('What is 15% of 2340?')), '351');
  assert.equal(calculator('log(1000)'), '3');
  assert.throws(() => calculator('import({a: 1})'));
  assert.throws(() => calculator('-'));
});
