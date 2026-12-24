// Runs the agent command executor from code.ts against the stand-in in support/.
// Each test is a batch the model can really send, and checks what happened to the layers.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from './support/figma-stand-in.mjs';

const hex = (paint) => '#' + ['r', 'g', 'b']
  .map((channel) => Math.round(paint.color[channel] * 255).toString(16).padStart(2, '0'))
  .join('');
const names = (container) => container.children.map((child) => child.name);
// Objects the plugin builds come from another realm, so they are compared as plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));

// A frame "Card" on the page holding the named rectangles, bottom to top.
const cardWith = (world, ...childNames) => {
  const card = world.figma.createFrame();
  card.name = 'Card';
  const children = childNames.map((name) => {
    const child = world.figma.createRectangle();
    child.name = name;
    card.appendChild(child);
    return child;
  });
  return { card, children };
};

test('setFill sets a solid colour', async () => {
  const world = createWorld();
  const button = world.figma.createRectangle();
  world.select(button);

  const result = await world.run([{ action: 'setFill', nodeId: button.id, color: '#3B82F6' }]);

  assert.deepEqual(result, { success: 1, failed: 0, skipped: 0, error: null });
  assert.equal(button.fills.length, 1);
  assert.equal(button.fills[0].type, 'SOLID');
  assert.equal(hex(button.fills[0]), '#3b82f6');
});

test('setFill keeps a gradient and shifts its hue', async () => {
  const world = createWorld();
  const banner = world.figma.createRectangle();
  banner.fills = [{
    type: 'GRADIENT_LINEAR',
    gradientTransform: [[1, 0, 0], [0, 1, 0]],
    gradientStops: [
      { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
      { position: 1, color: { r: 0.5, g: 0, b: 0, a: 0.5 } }
    ]
  }];
  world.select(banner);

  const result = await world.run([{ action: 'setFill', nodeId: banner.id, color: '#0000FF' }]);

  assert.equal(result.success, 1);
  const [first, second] = banner.fills[0].gradientStops;
  assert.equal(banner.fills[0].type, 'GRADIENT_LINEAR');
  assert.ok(first.color.b > first.color.r, 'the red stop turned blue');
  assert.equal(second.color.a, 0.5, 'stop alpha is kept');
});

test('setFill refuses a colour it cannot read instead of painting black', async () => {
  const world = createWorld();
  const button = world.figma.createRectangle();
  world.select(button);

  const result = await world.run([{ action: 'setFill', nodeId: button.id, color: 'blue' }]);

  assert.equal(result.failed, 1);
  assert.match(result.error, /hex color/);
  assert.equal(hex(button.fills[0]), '#ffffff');
});

test('a command that needs no target runs once, whatever is selected', async () => {
  const grid = { action: 'createAdvancedGrid', pattern: 'grid', shape: 'rectangle', rows: 2, cols: 2, cellWidth: 50, cellHeight: 50, spacing: 10 };

  const empty = createWorld();
  assert.equal((await empty.run([grid])).success, 1);
  assert.equal(empty.page.children.length, 1);

  const busy = createWorld();
  busy.select(busy.figma.createRectangle(), busy.figma.createRectangle(), busy.figma.createRectangle());
  assert.equal((await busy.run([grid])).success, 1);
  assert.equal(busy.page.children.length, 4, 'three rectangles and one grid');
});

test('each connector command draws one connector', async () => {
  const world = createWorld({ editorType: 'figjam' });
  const stickies = [0, 1, 2, 3, 4].map(() => world.figma.createSticky());
  world.select(...stickies);

  const result = await world.run([0, 1, 2, 3].map((i) => ({
    action: 'createConnector', startNodeId: stickies[i].id, endNodeId: stickies[i + 1].id
  })));

  assert.equal(result.success, 4);
  assert.equal(world.page.findAll((node) => node.type === 'CONNECTOR').length, 4);

  const unselected = createWorld({ editorType: 'figjam' });
  const [from, to] = [unselected.figma.createSticky(), unselected.figma.createSticky()];
  assert.equal((await unselected.run([{ action: 'createConnector', startNodeId: from.id, endNodeId: to.id }])).success, 1);
});

test('alignNodes works on the layers it names with nothing selected', async () => {
  const world = createWorld();
  const [left, right] = [world.figma.createRectangle(), world.figma.createRectangle()];
  right.x = 300;

  const result = await world.run([{ action: 'alignNodes', nodeIds: [left.id, right.id], alignment: 'LEFT' }]);

  assert.equal(result.success, 1);
  assert.equal(right.x, 0);
});

test('group keeps the layers in their frame, at the same place in the order', async () => {
  const world = createWorld();
  const { card, children: [background, icon, label, badge] } = cardWith(world, 'Background', 'Icon', 'Label', 'Badge');
  world.select(card);

  const result = await world.run([{ action: 'group', nodeIds: [icon.id, label.id], name: 'Content' }]);

  assert.equal(result.success, 1);
  assert.deepEqual(names(card), ['Background', 'Content', 'Badge']);
  assert.deepEqual(names(card.children[1]), ['Icon', 'Label']);
  assert.equal(background.parent, card);
  assert.equal(badge.parent, card);
});

test('a boolean operation stays in the frame too', async () => {
  const world = createWorld();
  const { card, children: [first, second] } = cardWith(world, 'A', 'B');
  world.select(card);

  const result = await world.run([{ action: 'union', nodeIds: [first.id, second.id], name: 'Shape' }]);

  assert.equal(result.success, 1);
  assert.deepEqual(names(card), ['Shape']);
  assert.deepEqual(names(world.page), ['Card']);
});

test('group goes where the command says when it names a parent', async () => {
  const world = createWorld();
  const { children: [first, second] } = cardWith(world, 'A', 'B');
  const other = world.figma.createFrame();
  other.name = 'Other';

  await world.run([{ action: 'group', nodeIds: [first.id, second.id], parentId: other.id, name: 'Moved' }]);

  assert.deepEqual(names(other), ['Moved']);
});

test('moveTo fails when its parent is missing or cannot be found', async () => {
  const world = createWorld();
  const { card, children: [badge] } = cardWith(world, 'Badge');
  world.select(badge);

  const noParent = await world.run([{ action: 'moveTo', nodeId: badge.id, x: 20, y: 20 }]);
  assert.equal(noParent.failed, 1);
  assert.match(noParent.error, /needs a parentId/);

  const unknown = await world.run([{ action: 'moveTo', nodeId: badge.id, parentId: '999:999' }]);
  assert.equal(unknown.failed, 1);
  assert.match(unknown.error, /was not found/);

  assert.equal(badge.parent, card, 'the layer never left its frame');
});

test('moveTo moves a layer into the parent it names', async () => {
  const world = createWorld();
  const { children: [badge] } = cardWith(world, 'Badge');
  const target = world.figma.createFrame();
  world.select(badge);

  const result = await world.run([{ action: 'moveTo', nodeId: badge.id, parentId: target.id }]);

  assert.equal(result.success, 1);
  assert.equal(badge.parent, target);
});

test('flatten leaves the result where the layer was', async () => {
  const world = createWorld();
  const button = world.figma.createFrame();
  button.name = 'Button';
  const icon = world.figma.group([world.figma.createRectangle(), world.figma.createRectangle()], button);
  const label = world.figma.createRectangle();
  label.name = 'Label';
  button.appendChild(label);
  world.select(button);

  const result = await world.run([{ action: 'flatten', nodeId: icon.id, name: 'Icon' }]);

  assert.equal(result.success, 1);
  assert.deepEqual(names(button), ['Icon', 'Label']);
  assert.equal(button.children[0].type, 'VECTOR');
});

test('a command can use the refId of a layer the same batch creates', async () => {
  const world = createWorld();

  const result = await world.run([
    { action: 'createFrame', refId: 'card', name: 'Card', width: 200, height: 100 },
    { action: 'rename', refId: 'card', name: 'Pricing card' }
  ]);

  assert.equal(result.failed, 0);
  assert.equal(result.error, null);
  assert.deepEqual(names(world.page), ['Pricing card']);
});

test('two commands that create the same refId are still refused', async () => {
  const world = createWorld();

  const result = await world.run([
    { action: 'createFrame', refId: 'card', width: 100, height: 100 },
    { action: 'createRectangle', refId: 'card', width: 100, height: 100 }
  ]);

  assert.match(result.error, /same refId "card"/);
  assert.equal(world.page.children.length, 0);
});

test('edits to a duplicate run after the duplicate exists', async () => {
  const world = createWorld();
  const card = world.figma.createRectangle();
  card.name = 'Card';
  world.select(card);

  const result = await world.run([
    { action: 'duplicate', nodeId: card.id, refId: 'copy' },
    { action: 'rename', nodeId: 'copy', name: 'Card copy' }
  ]);

  assert.equal(result.failed, 0);
  assert.deepEqual(names(world.page), ['Card', 'Card copy']);
});

test('rectangles that name a parent are created inside it', async () => {
  const world = createWorld();
  const card = world.figma.createFrame();
  card.name = 'Card';
  world.select(card);

  const result = await world.run([
    { action: 'createRectangle', parentId: card.id, name: 'Divider 1', x: 0, y: 40, width: 200, height: 1 },
    { action: 'createRectangle', parentId: card.id, name: 'Divider 2', x: 0, y: 80, width: 200, height: 1 }
  ]);

  assert.equal(result.success, 2);
  assert.deepEqual(names(card), ['Divider 1', 'Divider 2']);
  assert.deepEqual(names(world.page), ['Card']);
});

test('setText reads the text under a neighbouring key and never erases without one', async () => {
  const world = createWorld();
  const title = world.figma.createText();
  title.characters = 'Hello';
  world.select(title);

  assert.equal((await world.run([{ action: 'setText', nodeId: title.id, characters: 'New copy' }])).success, 1);
  assert.equal(title.characters, 'New copy');

  const empty = await world.run([{ action: 'setText', nodeId: title.id }]);
  assert.equal(empty.failed, 1);
  assert.match(empty.error, /needs a "text" value/);
  assert.equal(title.characters, 'New copy');

  assert.equal((await world.run([{ action: 'setText', nodeId: title.id, text: '' }])).success, 1);
  assert.equal(title.characters, '', 'an explicit empty string still clears the text');
});

test('a colour swap keeps the opacity of the paint', async () => {
  const world = createWorld();
  const overlay = world.figma.createRectangle();
  overlay.fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0.1, visible: true }];
  world.select(overlay);

  const result = await world.run([{ action: 'swapPaints', nodeId: overlay.id, fromColor: '#000000', toColor: '#0000FF' }]);

  assert.equal(result.success, 1);
  assert.equal(hex(overlay.fills[0]), '#0000ff');
  assert.equal(overlay.fills[0].opacity, 0.1);
});

test('links keep their scheme, and only web, mail and phone links are accepted', async () => {
  const world = createWorld();
  const text = world.figma.createText();
  text.characters = 'Contact us';
  world.select(text);
  const link = (extra) => world.run([{ action: 'setRangeHyperlink', nodeId: text.id, substring: 'us', ...extra }]);

  assert.equal((await link({ url: 'mailto:hello@example.com' })).success, 1);
  assert.equal((await link({ url: 'example.com/pricing' })).success, 1);
  assert.equal((await link({ url: 'localhost:3000/docs' })).success, 1);
  assert.deepEqual(text.hyperlinks.map((entry) => entry.target.value), [
    'mailto:hello@example.com', 'https://example.com/pricing', 'https://localhost:3000/docs'
  ]);
  assert.deepEqual([text.hyperlinks[0].start, text.hyperlinks[0].end], [8, 10]);

  const script = await link({ url: 'javascript:alert(1)' });
  assert.equal(script.failed, 1);
  assert.match(script.error, /not supported/);
  assert.equal(text.hyperlinks.length, 3);
});

test('a link to another layer carries that layer\'s id', async () => {
  const world = createWorld();
  const text = world.figma.createText();
  text.characters = 'See details';
  const target = world.figma.createFrame();
  world.select(text);

  const result = await world.run([{ action: 'setRangeHyperlink', nodeId: text.id, linkType: 'NODE', value: target.id }]);

  assert.equal(result.success, 1);
  assert.deepEqual(plain(text.hyperlinks[0].target), { type: 'NODE', value: target.id });
});

test('a phrase that is not in the text is an error, not a link on the whole layer', async () => {
  const world = createWorld();
  const text = world.figma.createText();
  text.characters = 'Contact us';
  world.select(text);

  const linked = await world.run([{ action: 'setRangeHyperlink', nodeId: text.id, substring: 'Learn more', url: 'https://example.com' }]);
  const coloured = await world.run([{ action: 'setRangeFills', nodeId: text.id, substring: 'Learn more', color: '#FF0000' }]);

  assert.equal(linked.failed, 1);
  assert.match(linked.error, /was not found in the text/);
  assert.equal(coloured.failed, 1);
  assert.equal(text.hyperlinks.length, 0);
  assert.equal(text.rangeFills.length, 0);
});

test('a shadow keeps the zeros it was given', async () => {
  const world = createWorld();
  const card = world.figma.createRectangle();
  world.select(card);

  await world.run([{ action: 'addShadow', nodeId: card.id, color: '#000000', offsetX: 4, offsetY: 0, blur: 0, spread: 0 }]);
  await world.run([{ action: 'addShadow', nodeId: card.id, color: '#000000' }]);

  const [sharp, standard] = plain(card.effects);
  assert.deepEqual([sharp.offset, sharp.radius], [{ x: 4, y: 0 }, 0]);
  assert.deepEqual([standard.offset, standard.radius], [{ x: 0, y: 4 }, 8], 'defaults apply when nothing is given');
});

test('ungroup leaves the children where the group was', async () => {
  const world = createWorld();
  const frame = world.figma.createFrame();
  const backdrop = world.figma.createRectangle();
  backdrop.name = 'Backdrop';
  const group = world.figma.group([backdrop], frame);
  const top = world.figma.createRectangle();
  top.name = 'Top';
  frame.appendChild(top);
  world.select(frame);

  const result = await world.run([{ action: 'ungroup', nodeId: group.id }]);

  assert.equal(result.success, 1);
  assert.deepEqual(names(frame), ['Backdrop', 'Top']);
});

test('a numeric name does not break later lookups', async () => {
  const world = createWorld();
  const existing = world.figma.createRectangle();
  existing.name = 'Existing';
  world.select(existing);

  const result = await world.run([
    { action: 'createFrame', name: 2024, width: 100, height: 100 },
    { action: 'rename', nodeId: 'Existing', name: 'Renamed' }
  ]);

  assert.equal(result.failed, 0);
  assert.equal(existing.name, 'Renamed');
  assert.ok(names(world.page).includes('2024'));
});

test('a layer cannot be added inside an instance of an existing component', async () => {
  const world = createWorld();
  const component = world.figma.createComponent();
  component.name = 'Button';
  const instance = component.createInstance();
  world.select(instance);

  const result = await world.run([{ action: 'createText', parentId: instance.id, text: 'Badge' }]);

  assert.equal(result.failed, 1);
  assert.match(result.error, /is an instance/);
  assert.equal(component.children.length, 0, 'the main component is untouched');
  assert.equal(world.page.findAll((node) => node.type === 'TEXT').length, 0, 'no stray layer is left behind');
});

test('only a string or a number is read as a layer id', async () => {
  const world = createWorld();
  const selected = world.figma.createRectangle();
  const elsewhere = world.figma.createRectangle();
  elsewhere.name = 'Elsewhere';
  world.select(selected);

  // String(['12:34']) is "12:34": a list must not reach a layer the approval step never saw.
  const result = await world.run([{ action: 'rename', nodeId: [elsewhere.id], name: 'Renamed' }]);

  assert.equal(result.success, 0);
  assert.equal(result.failed, 1);
  assert.equal(elsewhere.name, 'Elsewhere');
});
