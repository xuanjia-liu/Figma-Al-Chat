import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyAiError, createAiHttpError } from '../ui/features/ai-errors.js';
import { findCommandsToReview, indexKnownNodes } from '../ui/features/agent/command-review.js';
import { escapeHtml, jsStringAttr, safeLinkUrl } from '../ui/utils/html.js';

test('escapeHtml neutralises markup and attribute breakouts', () => {
  assert.equal(escapeHtml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(0), '0');
});

test('jsStringAttr survives HTML decoding as one string literal', () => {
  const decode = (html) => html
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  for (const value of [`');alert(1)//`, '"><script>', 'a\\b\nc', '&quot;);alert(1);(&quot;', '\u2028']) {
    const attribute = jsStringAttr(value);
    assert.doesNotMatch(attribute, /["<>]/);
    assert.equal(new Function(`return ${decode(attribute)}`)(), value);
  }
});

test('safeLinkUrl only lets web and mail links through', () => {
  assert.equal(safeLinkUrl('https://example.com'), 'https://example.com');
  assert.equal(safeLinkUrl('mailto:a@example.com'), 'mailto:a@example.com');
  assert.equal(safeLinkUrl('javascript:alert(1)'), '');
  assert.equal(safeLinkUrl('data:text/html,x'), '');
});

test('agent commands that delete or reach outside the selection are reviewed', () => {
  const known = indexKnownNodes([{ id: '1:2', name: 'Card', children: [{ id: '1:3', name: 'Title' }] }]);
  const review = findCommandsToReview([
    { action: 'createFrame', refId: 'new' },
    { action: 'setFillColor', nodeId: '1:3' },
    { action: 'setFillColor', nodeId: '9:9' },
    { action: 'delete', nodeId: '1:2' },
    { action: 'delete', nodeId: 'new' },
    { action: 'selectNodes', nodeIds: ['9:9'] }
  ], known);
  assert.deepEqual(review.destructive, [{ action: 'delete', target: 'Card' }, { action: 'delete', target: 'new' }]);
  assert.deepEqual(review.outside, [{ action: 'setFillColor', target: '9:9' }]);
});

test('AI failures are sorted by what the user can do about them', () => {
  const http = (status, message) => classifyAiError(createAiHttpError({ status }, { error: { message } }));
  assert.equal(http(401, 'nope'), 'auth');
  assert.equal(http(400, 'API key not valid. Please pass a valid API key.'), 'auth');
  assert.equal(http(429, 'slow down'), 'quota');
  assert.equal(http(404, 'missing'), 'model');
  assert.equal(http(503, 'overloaded'), 'server');
  assert.equal(http(400, 'This model has a maximum context length'), 'tooLong');
  assert.equal(classifyAiError(new TypeError('Failed to fetch')), 'network');
  assert.equal(classifyAiError(new Error('???')), 'unknown');
});
