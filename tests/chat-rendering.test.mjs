// The chat's Markdown renderer and the parser for agent replies, run from ui/main.js itself.
import assert from 'node:assert/strict';
import test from 'node:test';
import { safeLinkUrl } from '../ui/utils/html.js';
import { loadUiFunction } from './support/ui-function.mjs';

const parseMarkdown = loadUiFunction('parseMarkdown', {
  safeLinkUrl,
  t: (key) => key,
  highlightCode: (code) => code,
  parseEmojiShortcodes: (text) => text,
  unwrapInlineCodeNodeRefs: (text) => text,
  normalizeNodeRefMentions: (text) => text,
  CSS_COLOR_NAMES: ['red', 'blue', 'tan']
});

test('names with underscores keep them', () => {
  assert.equal(parseMarkdown('Rename icon_arrow_left to icon_arrow_right'), '<p>Rename icon_arrow_left to icon_arrow_right</p>');
  assert.equal(parseMarkdown('my__private__name'), '<p>my__private__name</p>');
});

test('arithmetic and wildcards are not italics', () => {
  assert.equal(parseMarkdown('2 * 3 * 4 and a*b*c'), '<p>2 * 3 * 4 and a*b*c</p>');
  assert.equal(parseMarkdown('Export *.png and *.svg'), '<p>Export *.png and *.svg</p>');
});

test('emphasis still works at the edges of words', () => {
  assert.equal(parseMarkdown('This is *important* and _noted_.'), '<p>This is <em>important</em> and <em>noted</em>.</p>');
  assert.equal(parseMarkdown('**Bold** and __also bold__'), '<p><strong>Bold</strong> and <strong>also bold</strong></p>');
  assert.equal(parseMarkdown('***both***'), '<p><em><strong>both</strong></em></p>');
  assert.equal(parseMarkdown('これは**重要**です'), '<p>これは<strong>重要</strong>です</p>');
});

test('a link keeps the underscores in its address', () => {
  const bare = parseMarkdown('See https://example.com/foo_bar_baz for details');
  assert.match(bare, /href="https:\/\/example\.com\/foo_bar_baz"/);
  assert.match(bare, />https:\/\/example\.com\/foo_bar_baz<\/a>/);

  const named = parseMarkdown('[the *full* guide](https://example.com/a_b_c)');
  assert.match(named, /href="https:\/\/example\.com\/a_b_c"/);
  assert.match(named, />the <em>full<\/em> guide<\/a>/);
});

test('a layer pill keeps the layer name as it is', () => {
  const html = parseMarkdown('Updated [icon_arrow_left]{12:34}.');
  assert.match(html, /<span class="node-pill" data-node-id="12:34"[^>]*>icon_arrow_left<\/span>/);
});

test('text that looks like an internal token is shown as text', () => {
  for (const literal of ['%%%CODEBLOCK0%%%', '%%%INLINECODE5%%%', '%%%PLACEHOLDER0%%%', '%%%NODEREF2%%%']) {
    assert.equal(parseMarkdown(`The marker ${literal} is internal`), `<p>The marker ${literal} is internal</p>`, literal);
  }
  // Next to a real block of the same kind, the literal still stays a literal.
  const html = parseMarkdown('`real` and %%%INLINECODE0%%%');
  assert.match(html, /<code[^>]*>real<\/code> and %%%INLINECODE0%%%/);
});

test('code is left alone and put back whole', () => {
  const html = parseMarkdown('Use `snake_case_name` here:\n```js\nconst a_b_c = 2 * 3 * 4;\n```');
  assert.match(html, /<code[^>]*>snake_case_name<\/code>/);
  assert.match(html, /<pre><code class="language-js">const a_b_c = 2 \* 3 \* 4;<\/code><\/pre>/);
  assert.doesNotMatch(html, /%%%/);
});

test('inline code inside a link is put back', () => {
  const html = parseMarkdown('[open `config`](https://example.com)');
  assert.match(html, /<a [^>]*>open <code[^>]*>config<\/code><\/a>/);
});

test('markup in a message is escaped', () => {
  const html = parseMarkdown('<img src=x onerror=alert(1)> and [x](javascript:alert(1))');
  assert.doesNotMatch(html, /<img|href="javascript/);
});

test('lists, headings and tables still render', () => {
  assert.equal(parseMarkdown('* one\n* two'), '<ul>\n<li>one\n</li>\n<li>two\n</li>\n</ul>');
  assert.match(parseMarkdown('## Title\ntext'), /<h2>Title<\/h2>\n<p>text<\/p>/);
  assert.match(parseMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |'), /<table><thead><tr><th>a<\/th><th>b<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
});

// --- Agent replies ---

const parseAgentCommands = loadUiFunction('parseAgentCommands', { t: (key) => `<${key}>` });
const card = { action: 'createFrame', refId: 'card', name: 'Card' };
const payload = JSON.stringify({ message: 'Created the card', commands: [card] });

test('a reply that is only JSON is read as before', () => {
  assert.deepEqual(parseAgentCommands(payload), { message: 'Created the card', commands: [card] });
  assert.deepEqual(parseAgentCommands(`\`\`\`json\n${payload}\n\`\`\``), { message: 'Created the card', commands: [card] });
  assert.deepEqual(parseAgentCommands(JSON.stringify([card])), { message: null, commands: [card] });
});

test('JSON wrapped in a sentence still runs its commands', () => {
  // This used to show "Created the card" and run nothing.
  assert.deepEqual(parseAgentCommands(`Sure, here it is:\n${payload}\nLet me know!`), { message: 'Created the card', commands: [card] });
  assert.deepEqual(parseAgentCommands(`Here is the plan.\n\`\`\`json\n${payload}\n\`\`\`\nDone.`), { message: 'Created the card', commands: [card] });
});

test('the commands are found after another code block or an example object', () => {
  const reply = `First the CSS:\n\`\`\`css\n.card { color: red; }\n\`\`\`\nA token looks like {"name": "x"}.\n\`\`\`json\n${payload}\n\`\`\``;
  assert.deepEqual(parseAgentCommands(reply).commands, [card]);
});

test('prose around the JSON becomes the message when the JSON has none', () => {
  const reply = `I will add a frame.\n\`\`\`json\n${JSON.stringify({ commands: [card] })}\n\`\`\``;
  assert.deepEqual(parseAgentCommands(reply), { message: 'I will add a frame.', commands: [card] });
});

test('brackets inside strings do not confuse the search', () => {
  const tricky = { message: 'Use } and ] and \\" freely', commands: [{ action: 'setText', nodeId: '1:2', text: '{[" }' }] };
  assert.deepEqual(parseAgentCommands(`Result: ${JSON.stringify(tricky)} (end)`), tricky);
});

test('plain text with a brace stays plain text', () => {
  // This used to be replaced by "the AI response appears to be incomplete".
  for (const reply of ['Use the {name} placeholder for the label.', 'Set padding to { top: 8 } in code.', 'No JSON here [at all]']) {
    assert.deepEqual(parseAgentCommands(reply), { message: reply, commands: [] }, reply);
  }
});

test('a reply cut off inside its commands runs nothing and says so', () => {
  const cut = '{"message": "Created the card", "commands": [{"action": "createFrame", "refId": "card"}, {"action": "createTe';
  const result = parseAgentCommands(cut);
  assert.deepEqual(result.commands, []);
  assert.equal(result.message, 'Created the card\n\n<settings.messages.commands.incompleteReply>');

  assert.deepEqual(parseAgentCommands('```json\n{"commands": [{"action": "delete"'), {
    message: '<settings.messages.commands.incompleteReply>', commands: []
  });
});

test('JSON that is not a command reply is left for the caller', () => {
  // A follow-up question: no message and no commands, so the caller shows its own UI for it.
  const question = '{"question": "Which frame?", "options": ["A", "B"]}';
  assert.deepEqual(parseAgentCommands(question), { message: null, commands: [] });
  assert.deepEqual(parseAgentCommands(`[ASK_USER_BACK]\n\`\`\`json\n${question}\n\`\`\``), { message: null, commands: [] });
});

test('odd input does not throw', () => {
  assert.deepEqual(parseAgentCommands(undefined), { message: '', commands: [] });
  assert.deepEqual(parseAgentCommands(''), { message: '', commands: [] });
  assert.deepEqual(parseAgentCommands('{{{{[[[['), { message: '{{{{[[[[', commands: [] });
});

// --- The contrast report, from data to what the chat shows ---

test('the contrast report says how many layers could not be measured', () => {
  const formatColorContrastCheckerMarkdown = loadUiFunction('formatColorContrastCheckerMarkdown');
  const entry = { nodeName: 'btn_primary_label', ratio: 3.2, textHex: '#777777', bgHex: '#FFFFFF', textSizeClass: 'normal', aaPass: false, aaaPass: false };
  const measured = formatColorContrastCheckerMarkdown({ entries: [entry], worstRatio: 3.2, evaluatedCount: 1, aaFailCount: 1, aaaFailCount: 1 });
  assert.doesNotMatch(measured, /Not measured/);

  const withImages = formatColorContrastCheckerMarkdown({ entries: [entry], worstRatio: 3.2, evaluatedCount: 1, aaFailCount: 1, aaaFailCount: 1, undeterminedCount: 2 });
  assert.match(withImages, /\*\*Not measured:\*\* 2 text layer\(s\) sit on an image/);

  // Drawn in the chat, the layer name keeps its underscores and the footnote is still italic.
  const html = parseMarkdown(withImages);
  assert.match(html, /<td>btn_primary_label<\/td>/);
  assert.match(html, /<strong>Not measured:<\/strong> 2 text layer\(s\)/);
  assert.match(html, /<em>Large text: [^<]*check those by eye\.<\/em>/);
});

// --- A piece of a reply is never run as the reply ---

const prototypeCommand = { action: 'setReactions', nodeId: '1:2', actions: [{ type: 'NODE', destinationId: '3:4', navigation: 'NAVIGATE' }] };
const noteCommand = { action: 'addComment', nodeId: '1:2', message: 'Check the spacing' };

test('a cut-off reply does not run the commands that did arrive whole', () => {
  // The inner commands are complete JSON objects, and one has an "actions" list and one a
  // "message" of its own: both look like a reply when read alone.
  const cut = `{"message": "Wiring the prototype", "commands": [${JSON.stringify(prototypeCommand)}, ${JSON.stringify(noteCommand)}, {"action": "crea`;
  for (const reply of [cut, `Here you go:\n${cut}`, `\`\`\`json\n${cut}`]) {
    const result = parseAgentCommands(reply);
    assert.deepEqual(result.commands, [], reply.slice(0, 30));
    assert.equal(result.message, 'Wiring the prototype\n\n<settings.messages.commands.incompleteReply>');
  }
});

test('a reply that is not valid JSON runs nothing and says so', () => {
  // A trailing comma: the brackets balance, but it does not parse.
  const malformed = `{"message": "Wiring the prototype", "commands": [${JSON.stringify(prototypeCommand)}, ${JSON.stringify(noteCommand)},]}`;
  for (const reply of [malformed, `Done:\n${malformed}\nAnything else?`]) {
    const result = parseAgentCommands(reply);
    assert.deepEqual(result.commands, []);
    assert.equal(result.message, 'Wiring the prototype\n\n<settings.messages.commands.incompleteReply>');
  }
});

test('brackets in the prose around the reply do not hide it', () => {
  assert.deepEqual(parseAgentCommands(`[1] As asked {see note}:\n${payload}`).commands, [card]);
  // A bracket that is never closed ends the search, and the code block is still read.
  assert.deepEqual(parseAgentCommands(`Sorry about that :[\n\`\`\`json\n${payload}\n\`\`\``).commands, [card]);
});

test('the reply is read when text follows the JSON', () => {
  assert.deepEqual(parseAgentCommands(`${payload}\n\nLet me know if you want changes.`), { message: 'Created the card', commands: [card] });
});
