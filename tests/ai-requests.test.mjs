// Reading provider replies, repairing rejected request parameters, and what history is sent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyAiError } from '../ui/features/ai-errors.js';
import { readGeminiReply, readOpenAIReply } from '../ui/features/ai-replies.js';
import { isTextOnlyOpenAIModel, repairChatRequestBody } from '../ui/features/openai-compat.js';
import { loadUiFunction } from './support/ui-function.mjs';

const kindOf = (run) => {
  try {
    run();
  } catch (error) {
    return classifyAiError(error);
  }
  return 'no error';
};

test('a Gemini reply with text is read, across parts and without the reasoning', () => {
  const reply = readGeminiReply({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking…', thought: true }, { text: 'Hello ' }, { text: 'there' }] } }]
  });
  assert.equal(reply.text, 'Hello there');
  assert.equal(reply.finishReason, 'STOP');
});

test('a Gemini reply without text says why, where it used to throw on undefined', () => {
  assert.equal(kindOf(() => readGeminiReply({ promptFeedback: { blockReason: 'SAFETY' } })), 'blocked');
  assert.equal(kindOf(() => readGeminiReply({ candidates: [{ finishReason: 'SAFETY' }] })), 'blocked');
  assert.equal(kindOf(() => readGeminiReply({ candidates: [{ finishReason: 'RECITATION', content: {} }] })), 'blocked');
  assert.equal(kindOf(() => readGeminiReply({ candidates: [{ finishReason: 'MAX_TOKENS', content: { role: 'model' } }] })), 'tokenLimit');
  assert.equal(kindOf(() => readGeminiReply({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '  ' }] } }] })), 'empty');
  assert.equal(kindOf(() => readGeminiReply({ candidates: [] })), 'empty');
  assert.equal(kindOf(() => readGeminiReply({})), 'empty');
  assert.equal(kindOf(() => readGeminiReply(null)), 'empty');
});

test('a Gemini reply that is only an image is accepted where the caller places images', () => {
  const data = { candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }] };
  assert.equal(kindOf(() => readGeminiReply(data)), 'empty');
  const reply = readGeminiReply(data, { imageIsEnough: true });
  assert.equal(reply.text, '');
  assert.equal(reply.parts[0].inlineData.data, 'AAAA');
});

test('an OpenAI reply with text is read, as a string or as parts', () => {
  assert.deepEqual(readOpenAIReply({ choices: [{ finish_reason: 'stop', message: { content: 'Hi' } }] }), { text: 'Hi', finishReason: 'stop' });
  assert.equal(readOpenAIReply({ choices: [{ message: { content: [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }] } }] }).text, 'AB');
});

test('an OpenAI reply without text says why', () => {
  assert.equal(kindOf(() => readOpenAIReply({ choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'I can’t help with that.' } }] })), 'blocked');
  assert.equal(kindOf(() => readOpenAIReply({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] })), 'blocked');
  assert.equal(kindOf(() => readOpenAIReply({ choices: [{ finish_reason: 'length', message: { content: '' } }] })), 'tokenLimit');
  assert.equal(kindOf(() => readOpenAIReply({ choices: [] })), 'empty');
  assert.equal(kindOf(() => readOpenAIReply({ error: { message: 'model is loading' } })), 'empty');
  assert.equal(kindOf(() => readOpenAIReply(undefined)), 'empty');
});

test('the wording of a refusal is not mistaken for another kind of failure', () => {
  // "quota" and "api key" in the model's own words must not turn this into a quota or key error.
  const refusal = { choices: [{ message: { content: null, refusal: 'I cannot share an API key or discuss your quota.' } }] };
  assert.equal(kindOf(() => readOpenAIReply(refusal)), 'blocked');
});

// --- Rejected request parameters ---

const rejected = (message, param) => ({ error: { message, type: 'invalid_request_error', param } });

test('an output limit above what the model accepts is lowered to the stated maximum', () => {
  const body = { model: 'gpt-4o', messages: [], max_tokens: 65536, temperature: 0.3 };
  const error = rejected('max_tokens is too large: 65536. This model supports at most 16384 completion tokens, whereas you provided 65536.', 'max_tokens');
  assert.deepEqual(repairChatRequestBody(body, 400, error), { ...body, max_tokens: 16384 });

  const newer = { model: 'gpt-5', messages: [], max_completion_tokens: 500000 };
  const newerError = rejected('max_completion_tokens is too large: 500000. This model supports at most 128,000 completion tokens.', 'max_completion_tokens');
  assert.deepEqual(repairChatRequestBody(newer, 400, newerError), { ...newer, max_completion_tokens: 128000 });
});

test('a limit that is rejected without a stated maximum is left out', () => {
  const body = { model: 'local', messages: [], max_tokens: 65536 };
  assert.deepEqual(repairChatRequestBody(body, 400, rejected('Invalid max_tokens value', 'max_tokens')), { model: 'local', messages: [] });
});

test('the older name of the limit is swapped for the one the model asks for', () => {
  const body = { model: 'o4-mini', messages: [], max_tokens: 65536, temperature: 0.3 };
  const error = rejected("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", 'max_tokens');
  assert.deepEqual(repairChatRequestBody(body, 400, error), { model: 'o4-mini', messages: [], temperature: 0.3, max_completion_tokens: 65536 });
});

test('a temperature the model does not take is left out', () => {
  const body = { model: 'o4-mini', messages: [], max_completion_tokens: 65536, temperature: 0.3 };
  const error = rejected("Unsupported value: 'temperature' does not support 0.3 with this model. Only the default (1) value is supported.", 'temperature');
  assert.deepEqual(repairChatRequestBody(body, 400, error), { model: 'o4-mini', messages: [], max_completion_tokens: 65536 });
});

test('other rejections are not touched', () => {
  const body = { model: 'gpt-4o', messages: [], max_tokens: 65536, temperature: 0.3 };
  assert.equal(repairChatRequestBody(body, 400, rejected('Invalid image data', 'messages')), null);
  assert.equal(repairChatRequestBody(body, 401, rejected('max_tokens is too large', 'max_tokens')), null);
  assert.equal(repairChatRequestBody(body, 429, rejected('Rate limit reached')), null);
  assert.equal(repairChatRequestBody(body, 400, null), null);
  // Already at or under the stated maximum: lowering it again would loop.
  const atLimit = { ...body, max_tokens: 16384 };
  const error = rejected('This model supports at most 16384 completion tokens (max_tokens).', 'max_tokens');
  assert.deepEqual(repairChatRequestBody(atLimit, 400, error), { model: 'gpt-4o', messages: [], temperature: 0.3 });
  assert.equal(repairChatRequestBody({ model: 'gpt-4o', messages: [], temperature: 0.3 }, 400, error), null);
});

test('only models known to take text alone are swapped when an image is attached', () => {
  for (const id of ['gpt-3.5-turbo', 'o1-mini', 'o1-preview', 'o3-mini-2025-01-31']) assert.equal(isTextOnlyOpenAIModel(id), true, id);
  // gpt-4o used to be replaced by gpt-5 without a word.
  for (const id of ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-5', 'gpt-5-nano', 'o1', 'o3', 'o4-mini', 'llava', '']) assert.equal(isTextOnlyOpenAIModel(id), false, id);
});

// --- The request helper in main.js: repairs, then retries ---

function makeFetchHelper(responses) {
  const sent = [];
  const openAICompatFetch = loadUiFunction('openAICompatFetch', {
    repairChatRequestBody,
    openAICompatUrl: (path) => `https://api.example.test/v1/${path}`,
    compatHttpFetch: async (url, init) => {
      sent.push({ url, body: init.body && JSON.parse(init.body), signal: init.signal });
      const next = responses.shift();
      return new Response(JSON.stringify(next.body), { status: next.status });
    }
  });
  return { openAICompatFetch, sent };
}

test('a rejected limit is repaired and the request sent again', async () => {
  const { openAICompatFetch, sent } = makeFetchHelper([
    { status: 400, body: rejected("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", 'max_tokens') },
    { status: 400, body: rejected("Unsupported value: 'temperature' does not support 0.3 with this model.", 'temperature') },
    { status: 400, body: rejected('max_completion_tokens is too large: 65536. This model supports at most 32768 completion tokens.', 'max_completion_tokens') },
    { status: 200, body: { choices: [{ message: { content: 'ok' } }] } }
  ]);
  const signal = new AbortController().signal;
  const response = await openAICompatFetch('chat/completions', {
    method: 'POST',
    body: JSON.stringify({ model: 'o4-mini', messages: [], max_tokens: 65536, temperature: 0.3 }),
    signal
  });
  assert.equal(response.status, 200);
  assert.deepEqual(sent.map(request => request.body), [
    { model: 'o4-mini', messages: [], max_tokens: 65536, temperature: 0.3 },
    { model: 'o4-mini', messages: [], temperature: 0.3, max_completion_tokens: 65536 },
    { model: 'o4-mini', messages: [], max_completion_tokens: 65536 },
    { model: 'o4-mini', messages: [], max_completion_tokens: 32768 }
  ]);
  assert.ok(sent.every(request => request.signal === signal), 'a retry can still be stopped');
});

test('a rejection it cannot repair comes back to the caller unread', async () => {
  const { openAICompatFetch, sent } = makeFetchHelper([{ status: 401, body: rejected('Incorrect API key provided') }]);
  const response = await openAICompatFetch('chat/completions', { method: 'POST', body: JSON.stringify({ model: 'gpt-4o', messages: [] }) });
  assert.equal(response.status, 401);
  assert.equal(sent.length, 1);
  assert.equal((await response.json()).error.message, 'Incorrect API key provided');
});

test('requests other than chat are passed straight through', async () => {
  const { openAICompatFetch, sent } = makeFetchHelper([{ status: 400, body: rejected('max_tokens is too large', 'max_tokens') }]);
  const response = await openAICompatFetch('models', { headers: {} });
  assert.equal(response.status, 400);
  assert.equal(sent.length, 1);
});

// --- What history goes out with a message ---

function makeHistoryHelpers(chatHistory) {
  const scope = { chatHistory };
  return {
    getHistoryBeforeCurrentTurn: loadUiFunction('getHistoryBeforeCurrentTurn', scope),
    recordUserTurn: loadUiFunction('recordUserTurn', scope)
  };
}

test('the message being sent is left out of the history that goes with it', () => {
  const earlier = [{ role: 'user', parts: [{ text: 'first' }] }, { role: 'model', parts: [{ text: 'reply' }] }];
  const current = { role: 'user', parts: [{ text: 'second' }, { inline_data: { mime_type: 'image/png', data: 'AAAA' } }] };
  const chatHistory = [...earlier, current];
  const { getHistoryBeforeCurrentTurn } = makeHistoryHelpers(chatHistory);
  assert.deepEqual(getHistoryBeforeCurrentTurn(), earlier);
  assert.equal(chatHistory.length, 3, 'the saved history keeps the message');

  // "Continue" sends its own prompt after the model's reply: nothing is left out then.
  assert.deepEqual(makeHistoryHelpers(earlier).getHistoryBeforeCurrentTurn(), earlier);
  assert.deepEqual(makeHistoryHelpers([]).getHistoryBeforeCurrentTurn(), []);
});

test('a message the caller already recorded is not recorded a second time', () => {
  const chatHistory = [{ role: 'model', parts: [{ text: 'reply' }] }, { role: 'user', parts: [{ text: 'Explain this ' }] }];
  const { recordUserTurn } = makeHistoryHelpers(chatHistory);
  const parts = [{ inline_data: { mime_type: 'image/png', data: 'AAAA' } }, { text: 'Explain this' }];
  recordUserTurn(parts, 'Explain this');
  assert.equal(chatHistory.length, 2);
  assert.equal(chatHistory[1].parts, parts, 'the fuller copy, with the image, is the one kept');
});

test('a new message is added after an earlier one that got no reply', () => {
  const chatHistory = [{ role: 'user', parts: [{ text: 'first try' }] }];
  const { recordUserTurn } = makeHistoryHelpers(chatHistory);
  recordUserTurn([{ text: 'second try' }], 'second try');
  assert.deepEqual(chatHistory.map(turn => turn.parts[0].text), ['first try', 'second try']);
  recordUserTurn([{ text: 'What can you tell me about these images?' }], '');
  assert.equal(chatHistory.length, 3);
});

// --- Requests the plugin answers through a shared slot ---

test('a finished request leaves no timer behind to cancel the next one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requestFromPlugin = loadUiFunction('requestFromPlugin');
  let slot = null;
  const request = (timeoutMessage) => requestFromPlugin({
    register(resolve) {
      slot = resolve;
    },
    isPending: (resolve) => slot === resolve,
    release() {
      slot = null;
    },
    timeoutMs: 15000,
    timeoutMessage
  });
  const answer = (value) => {
    const resolve = slot;
    slot = null;
    resolve(value);
  };

  const first = request('first timed out');
  t.mock.timers.tick(1000);
  answer('first answer');
  assert.equal(await first, 'first answer');

  // The second request starts 10 s later, inside what was the first one's 15 s window.
  t.mock.timers.tick(9000);
  const second = request('second timed out');
  t.mock.timers.tick(6000); // the first request's timer would have fired here and emptied the slot
  assert.notEqual(slot, null, 'the second request is still waiting for its answer');
  answer('second answer');
  assert.equal(await second, 'second answer');
});

test('a request that is never answered times out and frees the slot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requestFromPlugin = loadUiFunction('requestFromPlugin');
  let slot = null;
  let cancelled = 0;
  const pending = requestFromPlugin({
    register(resolve) {
      slot = resolve;
    },
    isPending: (resolve) => slot === resolve,
    release() {
      slot = null;
    },
    timeoutMs: 5000,
    timeoutMessage: 'no answer',
    onTimeout() {
      cancelled++;
    }
  });
  t.mock.timers.tick(5000);
  await assert.rejects(pending, /no answer/);
  assert.equal(slot, null);
  assert.equal(cancelled, 1);
});

test('a request whose slot was taken over still ends, without touching the newer one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requestFromPlugin = loadUiFunction('requestFromPlugin');
  let slot = null;
  const request = (timeoutMessage) => requestFromPlugin({
    register(resolve) {
      slot = resolve;
    },
    isPending: (resolve) => slot === resolve,
    release() {
      slot = null;
    },
    timeoutMs: 15000,
    timeoutMessage
  });
  const older = request('older timed out');
  t.mock.timers.tick(5000);
  const newer = request('newer timed out');
  t.mock.timers.tick(10000);
  await assert.rejects(older, /older timed out/);
  assert.notEqual(slot, null, 'the newer request keeps the slot');
  slot('newer answer');
  assert.equal(await newer, 'newer answer');
});

// --- Image model lists for two providers at once ---

test('each provider\'s image models are listed under that provider', async () => {
  // The two requests run in parallel. They used to take turns setting one shared "selected
  // provider" variable, so both could ask the same provider and file the answer under the other.
  const asked = [];
  const cachedImageModelsByProvider = { gemini: null, openai: null, ollama: null };
  const scope = {
    selectedProvider: 'ollama', // what the user has selected plays no part
    DEFAULT_IMAGE_MODELS: [],
    cachedImageModelsByProvider,
    imageModelsPromisesByProvider: { gemini: null, openai: null, ollama: null },
    listOpenAIImageModels: async (apiKey) => {
      asked.push(`openai:${apiKey}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return [{ id: 'gpt-image-1', displayName: 'GPT Image' }];
    },
    fetch: async (url) => {
      asked.push(`gemini:${new URL(url).searchParams.get('key')}`);
      return new Response(JSON.stringify({ models: [{ name: 'models/imagen-4', displayName: 'Imagen 4', supportedGenerationMethods: ['predict'] }] }));
    },
    geminiApiKey: 'g-key',
    openaiApiKey: 'o-key',
    console: { warn() {}, log() {}, error() {} }
  };
  scope.listImageGenerationModels = loadUiFunction('listImageGenerationModels', scope);
  const listAllImageGenerationModels = loadUiFunction('listAllImageGenerationModels', scope);

  const models = await listAllImageGenerationModels();
  assert.deepEqual(asked.sort(), ['gemini:g-key', 'openai:o-key']);
  assert.deepEqual(cachedImageModelsByProvider.openai.map((model) => model.id), ['gpt-image-1']);
  const openai = models.filter((model) => model.provider === 'openai' && !model.isProviderHeader);
  assert.deepEqual(openai.map((model) => model.id), ['gpt-image-1']);
  assert.ok(models.filter((model) => model.provider === 'gemini').every((model) => model.id !== 'gpt-image-1'));
});
