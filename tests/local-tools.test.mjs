// The local (no-AI) tools in code.ts: small parsing helpers, and the contrast checker run
// through its real message handler against the stand-in in support/.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from './support/figma-stand-in.mjs';

// Objects the plugin builds come from another realm, so they are compared as plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));
const solid = (r, g, b, opacity = 1) => [{ type: 'SOLID', color: { r, g, b }, opacity, visible: true }];

test('"Duplicate with instructions" reads each kind of line', () => {
  const { plugin } = createWorld();
  const apply = (instruction) => plugin.applyDuplicateTextInstruction(instruction, 'Hello Draft');

  // The example the form suggests: {text} stands for whatever the layer says.
  assert.equal(apply('Replace {text} with New Text 1'), 'New Text 1');
  assert.equal(apply('将 {text} 替换为新文本1'), '新文本1');
  assert.equal(apply('Replace draft with Final'), 'Hello Final');
  assert.equal(apply('replace Missing with X'), 'Hello Draft');
  assert.equal(apply('Replace Draft with $5 (was {text})'), 'Hello $5 (was Hello Draft)');
  assert.equal(apply('{text} (copy)'), 'Hello Draft (copy)');
  assert.equal(apply('Brand new text'), 'Brand new text');
});

test('a token line height of 1.2 is a multiplier, not 1.2 pixels', () => {
  const { plugin } = createWorld();
  const lineHeight = (value) => plain(plugin.parseTokenLineHeight(value));

  assert.deepEqual(lineHeight(1.2), { value: 120, unit: 'PERCENT' });
  assert.deepEqual(lineHeight(1.15), { value: 115, unit: 'PERCENT' });
  assert.deepEqual(lineHeight(24), { value: 24, unit: 'PIXELS' });
  assert.deepEqual(lineHeight('150%'), { value: 150, unit: 'PERCENT' });
  assert.deepEqual(lineHeight('24px'), { value: 24, unit: 'PIXELS' });
  assert.deepEqual(lineHeight('1.5'), { value: 150, unit: 'PERCENT' });
  assert.deepEqual(lineHeight('auto'), { unit: 'AUTO' });
  assert.equal(lineHeight(0), null);
  assert.equal(lineHeight('tall'), null);
});

test('token letter spacing keeps its unit', () => {
  const { plugin } = createWorld();
  const spacing = (value) => plain(plugin.parseTokenLetterSpacing(value));

  assert.deepEqual(spacing(0.5), { value: 0.5, unit: 'PIXELS' });
  assert.deepEqual(spacing('-2%'), { value: -2, unit: 'PERCENT' });
  assert.deepEqual(spacing('0.02em'), { value: 2, unit: 'PERCENT' });
  assert.equal(spacing(undefined), null);
});

test('shadow tokens are read in the format the model is asked for', () => {
  const { plugin } = createWorld();
  const shadow = (value) => plain(plugin.parseCssShadow(value));

  assert.deepEqual(shadow('0 1px 2px rgba(0,0,0,0.1)'), {
    inset: false, x: 0, y: 1, blur: 2, spread: 0, color: { r: 0, g: 0, b: 0, a: 0.1 }
  });
  assert.deepEqual(shadow('0px 4px 8px -2px #FF000080'), {
    inset: false, x: 0, y: 4, blur: 8, spread: -2, color: { r: 1, g: 0, b: 0, a: 128 / 255 }
  });
  assert.equal(shadow('inset 0 1px 0 #fff').inset, true);
  assert.equal(shadow('none'), null);
  assert.equal(shadow(undefined), null);
});

test('hyperlink targets keep their scheme', () => {
  const { plugin } = createWorld();
  const link = (value) => plain(plugin.normalizeHyperlinkUrl(value));

  assert.deepEqual(link('https://example.com'), { url: 'https://example.com' });
  assert.deepEqual(link('example.com'), { url: 'https://example.com' });
  assert.deepEqual(link('mailto:a@example.com'), { url: 'mailto:a@example.com' });
  assert.deepEqual(link('tel:+15550100'), { url: 'tel:+15550100' });
  assert.match(link('javascript:alert(1)').error, /not supported/);
  assert.match(link('').error, /needs a url/);
});

// One text layer in a white 400 x 200 frame, run through the contrast checker.
const contrastOf = async (build) => {
  const world = createWorld();
  const frame = world.figma.createFrame();
  frame.width = 400;
  frame.height = 200;
  frame.fills = solid(1, 1, 1);
  const text = world.figma.createText();
  text.characters = 'Label';
  text.x = 150;
  text.y = 80;
  text.width = 100;
  text.height = 20;
  text.fills = solid(1, 1, 1);
  build({ world, frame, text });
  world.select(frame);
  const messages = await world.send({ type: 'compute-color-contrast-checker', requestId: 'r1' });
  return messages.find((message) => message.type === 'color-contrast-checker-result');
};

test('the contrast check sees a shape behind the text', async () => {
  const result = await contrastOf(({ world, frame, text }) => {
    // White text on a blue rectangle, both inside a white frame.
    const button = world.figma.createRectangle();
    button.x = 100;
    button.y = 60;
    button.width = 200;
    button.height = 60;
    button.fills = solid(0, 0, 1);
    frame.appendChild(button);
    frame.appendChild(text);
  });

  assert.equal(result.ok, true);
  const [entry] = result.data.entries;
  assert.equal(entry.bgHex, '#0000FF');
  assert.ok(entry.ratio > 8 && entry.ratio < 9, `white on blue is about 8.6:1, got ${entry.ratio}`);
});

test('a shape above the text, or beside it, is not its background', async () => {
  const result = await contrastOf(({ world, frame, text }) => {
    text.fills = solid(0, 0, 0);
    frame.appendChild(text);
    const overlay = world.figma.createRectangle();
    overlay.x = 100;
    overlay.y = 60;
    overlay.width = 200;
    overlay.height = 60;
    overlay.fills = solid(0, 0, 1);
    frame.appendChild(overlay);
    const elsewhere = world.figma.createRectangle();
    elsewhere.x = 0;
    elsewhere.y = 0;
    elsewhere.width = 50;
    elsewhere.height = 50;
    elsewhere.fills = solid(1, 0, 0);
    frame.insertChild(0, elsewhere);
  });

  assert.equal(result.data.entries[0].bgHex, '#FFFFFF');
  assert.equal(Math.round(result.data.entries[0].ratio), 21);
});

test('layer opacity counts: black text at 20% on white is pale grey', async () => {
  const result = await contrastOf(({ frame, text }) => {
    text.fills = solid(0, 0, 0);
    text.opacity = 0.2;
    frame.appendChild(text);
  });

  const [entry] = result.data.entries;
  assert.equal(entry.textHex, '#CCCCCC');
  assert.ok(entry.ratio < 2, `about 1.6:1, got ${entry.ratio}`);
  assert.equal(entry.aaPass, false);
});

test('a faded group fades its background and its text together', async () => {
  const result = await contrastOf(({ world, frame, text }) => {
    // A black panel with white text, in a group at 50% opacity over the white frame.
    const panel = world.figma.createRectangle();
    panel.x = 100;
    panel.y = 60;
    panel.width = 200;
    panel.height = 60;
    panel.fills = solid(0, 0, 0);
    const group = world.figma.group([panel, text], frame);
    group.opacity = 0.5;
  });

  const [entry] = result.data.entries;
  assert.equal(entry.bgHex, '#808080');
  assert.equal(entry.textHex, '#FFFFFF');
});

test('text over an image is reported as not measurable', async () => {
  const result = await contrastOf(({ world, frame, text }) => {
    const photo = world.figma.createRectangle();
    photo.width = 400;
    photo.height = 200;
    photo.fills = [{ type: 'IMAGE', imageHash: 'abc', scaleMode: 'FILL', visible: true }];
    frame.appendChild(photo);
    frame.appendChild(text);
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /image/);
});

test('an opaque scrim over an image makes the text measurable again', async () => {
  const result = await contrastOf(({ world, frame, text }) => {
    const photo = world.figma.createRectangle();
    photo.width = 400;
    photo.height = 200;
    photo.fills = [{ type: 'IMAGE', imageHash: 'abc', scaleMode: 'FILL', visible: true }];
    const scrim = world.figma.createRectangle();
    scrim.width = 400;
    scrim.height = 200;
    scrim.fills = solid(0, 0, 0);
    frame.appendChild(photo);
    frame.appendChild(scrim);
    frame.appendChild(text);
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.entries[0].bgHex, '#000000');
  assert.equal(result.data.undeterminedCount, 0);
});

test('the last paint in a fill list is the one on top', async () => {
  const result = await contrastOf(({ frame, text }) => {
    frame.fills = [...solid(1, 1, 1), ...solid(0, 0, 0)];
    frame.appendChild(text);
  });

  assert.equal(result.data.entries[0].bgHex, '#000000');
});

// --- Fonts that cannot be loaded ---

test('loading a layer\'s fonts reports a font that is missing', async () => {
  const world = createWorld();
  world.unavailableFonts.add('Ghost Sans');
  const fine = world.figma.createText();
  const broken = world.figma.createText();
  broken.fontName = { family: 'Ghost Sans', style: 'Regular' };
  assert.equal(await world.plugin.loadAllFontsForTextNode(fine), true);
  assert.equal(await world.plugin.loadAllFontsForTextNode(broken), false);
});

test('vertical text leaves a layer untouched when its font is missing', async () => {
  const world = createWorld();
  world.unavailableFonts.add('Ghost Sans');
  const text = world.figma.createText();
  text.name = 'Headline';
  text.characters = 'Hello';
  text.fontName = { family: 'Ghost Sans', style: 'Regular' };
  world.page.appendChild(text);
  world.select(text);

  const messages = await world.send({ type: 'local-verticalize-text' });
  const result = messages.find((message) => message.type === 'local-verticalize-text-result');
  assert.ok(result, `no result; got ${messages.map((message) => `${message.type}: ${message.message || ''}`).join(', ')}`);
  assert.deepEqual(
    { updated: result.updated, failed: result.failed, missingFonts: result.missingFonts },
    { updated: 0, failed: 1, missingFonts: 1 }
  );
  // Nothing was rewritten, wrapped or removed.
  assert.equal(text.characters, 'Hello');
  assert.equal(text.parent, world.page);
  assert.equal(text.removed, false);
  assert.deepEqual(world.page.children.map((child) => child.name), ['Headline']);
});

// --- Design system extraction ---

test('a line height above 100% is reported as it is', async () => {
  const world = createWorld();
  const text = world.figma.createText();
  text.characters = 'Body copy';
  text.fontSize = 16;
  text.styledSegments = [{
    characters: 'Body copy', start: 0, end: 9,
    fontName: { family: 'Inter', style: 'Regular' }, fontSize: 16, fontWeight: 400,
    lineHeight: { unit: 'PERCENT', value: 150 },
    letterSpacing: { unit: 'PERCENT', value: -2 }
  }];
  world.page.appendChild(text);
  world.select(text);

  const messages = await world.send({ type: 'extract-design-system', source: 'selection', categories: ['typography'] });
  const result = messages.find((message) => message.type === 'design-system-extracted');
  assert.ok(result, `no result; got ${messages.map((message) => `${message.type}: ${message.message || ''}`).join(', ')}`);
  const [style] = plain(result.data.typography.styles);
  // 150% used to come out as "100%".
  assert.equal(style.lineHeight, '150%');
  assert.equal(style.letterSpacing, '-2%');
});
