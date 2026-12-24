// The approval step for agent commands (ui/features/agent/command-review.js), and that its lists
// still cover every action the executor in code.ts knows.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  DESTRUCTIVE_ACTIONS,
  FILE_WIDE_ACTIONS,
  VISIBLE_REMOVALS,
  findCommandsToReview,
  indexKnownNodes,
  isReadOnlyAction
} from '../ui/features/agent/command-review.js';

const known = indexKnownNodes([
  { id: '1:2', name: 'Card', children: [{ id: '1:3', name: 'Title' }, { id: '1:4', name: 'Photo' }] }
]);
const review = (...commands) => findCommandsToReview(commands, known);
const nothing = { destructive: [], outside: [] };

test('visible edits to selected layers run without a card', () => {
  assert.deepEqual(review(
    { action: 'setFill', nodeId: '1:3', color: '#FF0000' },
    { action: 'setText', nodeId: 'Title', text: 'Hello' },
    { action: 'createFrame', refId: 'panel', parentId: '1:2' },
    { action: 'createText', refId: 'label', parentId: 'panel' },
    { action: 'moveTo', nodeId: '1:4', parentId: 'panel' },
    { action: 'removeFill', nodeId: '1:3', index: 0 },
    { action: 'setAutoLayout' }
  ), nothing);
});

test('looking, selecting and scrolling are never reviewed', () => {
  assert.deepEqual(review(
    { action: 'getLocalStyles' },
    { action: 'selectNodes', nodeIds: ['9:9'] },
    { action: 'focus-node', nodeId: '9:9' },
    { action: 'zoom-to-selection' },
    { action: 'set-viewport', nodeId: '9:9' }
  ), nothing);
});

test('a removal is reviewed whatever its target is called', () => {
  // The old gate let this through: the target is a layer name that is also "a refId in the batch".
  assert.deepEqual(review({ action: 'delete', nodeId: 'Title', refId: 'Title' }).destructive,
    [{ action: 'delete', target: 'Title' }]);

  // A new group holds the layers that were grouped into it, so deleting it is not a clean-up.
  assert.deepEqual(review(
    { action: 'group', nodeIds: ['1:3', '1:4'], refId: 'bundle' },
    { action: 'delete', nodeId: 'bundle' }
  ).destructive, [{ action: 'delete', target: 'bundle' }]);

  assert.deepEqual(review({ action: 'delete', refId: '1:3' }).destructive, [{ action: 'delete', target: 'Title' }]);
  assert.deepEqual(review({ action: 'delete', nodeIds: ['1:3', '1:4'] }).destructive,
    [{ action: 'delete', target: 'Title' }, { action: 'delete', target: 'Photo' }]);
});

test('a removal says when it acts on the selection or outside it', () => {
  assert.deepEqual(review({ action: 'delete' }).destructive, [{ action: 'delete', target: '', note: 'selection' }]);
  assert.deepEqual(review({ action: 'flatten', nodeId: '9:9' }).destructive,
    [{ action: 'flatten', target: '9:9', note: 'outside' }]);
});

test('the card shows the real target, not a name the command supplies', () => {
  assert.deepEqual(review({ action: 'delete', nodeId: '1:2', name: 'temporary helper', styleId: 'x', id: 'y' }).destructive,
    [{ action: 'delete', target: 'Card' }]);
  assert.deepEqual(review({ action: 'removeStyle', id: 'S:abc', name: 'unused', nodeId: 'tmp' }).destructive,
    [{ action: 'removeStyle', target: 'S:abc' }]);
  assert.deepEqual(review({ action: 'removeMode', collectionId: 'VariableCollectionId:1:2', modeId: '1:0' }).destructive,
    [{ action: 'removeMode', target: 'VariableCollectionId:1:2' }]);
});

test('removals that leave no mark on the canvas are reviewed too', () => {
  for (const action of ['ungroup', 'detachInstance', 'removeAutoLayout', 'clearReactions', 'removeAnnotation', 'unbindVariable']) {
    assert.deepEqual(review({ action, nodeId: '1:3' }).destructive, [{ action, target: 'Title' }], action);
  }
});

test('a layer outside the selection is flagged however the command names it', () => {
  const flagged = (cmd) => review(cmd).outside.map((entry) => entry.target);

  assert.deepEqual(flagged({ action: 'setText', nodeId: '9:9', text: 'x' }), ['9:9']);
  // The executor falls back to refId when there is no nodeId.
  assert.deepEqual(flagged({ action: 'setText', refId: '9:9', text: 'x' }), ['9:9']);
  assert.deepEqual(flagged({ action: 'setText', nodeId: ['9:9'], text: 'x' }), ['9:9']);
  assert.deepEqual(flagged({ action: 'setText', nodeId: 'I9:9;1:3', text: 'x' }), ['I9:9;1:3']);
  assert.deepEqual(flagged({ action: 'group', nodeIds: ['1:3', '9:9'], refId: 'g' }), ['9:9']);
  assert.deepEqual(flagged({ action: 'moveTo', nodeId: '1:3', parentId: '9:9' }), ['9:9']);
  assert.deepEqual(flagged({ action: 'createFrame', refId: 'f', parentName: '9:9' }), ['9:9']);
  assert.deepEqual(flagged({ action: 'createComponentSet', refId: 's', variants: [{ nodeId: '1:3' }, { nodeId: '9:9' }] }), ['9:9']);
  assert.deepEqual(flagged({ action: 'duplicate', refId: '9:9' }), ['9:9']);
  // A name is only ever matched inside the selection or against layers the agent made.
  assert.deepEqual(flagged({ action: 'setText', nodeId: 'Some other layer', text: 'x' }), []);
});

test('edits to styles and variables are reviewed as file-wide', () => {
  assert.deepEqual(review(
    { action: 'updateStyle', styleId: 'S:abc', color: '#000000' },
    { action: 'setVariableValue', variableId: 'VariableID:1:2', value: 4 },
    { action: 'renameMode', collectionId: 'VariableCollectionId:3:4', modeId: '3:0', name: 'Dark' }
  ).outside, [
    { action: 'updateStyle', target: 'S:abc' },
    { action: 'setVariableValue', target: 'VariableID:1:2' },
    { action: 'renameMode', target: 'VariableCollectionId:3:4' }
  ]);
});

test('malformed command lists are ignored', () => {
  assert.deepEqual(findCommandsToReview(undefined, known), nothing);
  assert.deepEqual(review(null, 'delete', { action: 42 }, {}), nothing);
});

// --- The lists above against the executor ---

const code = fs.readFileSync(new URL('../code.ts', import.meta.url), 'utf8');
const executorStart = code.indexOf("case 'execute-commands'");
const executorEnd = executorStart + code.slice(executorStart + 1).search(/\n {4}case '[\w-]+': \{/);
const executor = code.slice(executorStart, executorEnd);
const executorActions = new Set([
  ...[...executor.matchAll(/case '([A-Za-z][\w-]*)'/g)].map((match) => match[1]),
  ...[...executor.matchAll(/cmd\.action === '([A-Za-z][\w-]*)'/g)].map((match) => match[1])
]);

test('the executor region of code.ts was found', () => {
  assert.ok(executorStart > 0 && executorEnd > executorStart);
  for (const action of ['delete', 'createFrame', 'setFill', 'unbindVariable']) assert.ok(executorActions.has(action), action);
});

test('every action the gate lists exists in the executor', () => {
  const listed = [...DESTRUCTIVE_ACTIONS, ...FILE_WIDE_ACTIONS, ...VISIBLE_REMOVALS];
  assert.deepEqual(listed.filter((action) => !executorActions.has(action)), []);
});

test('every removing action in the executor is sorted as reviewed or as visible', () => {
  const removing = [...executorActions].filter((action) => /^(remove|clear|delete|detach|flatten|ungroup|unbind)/.test(action));
  assert.ok(removing.length >= 15);
  assert.deepEqual(removing.filter((action) => !DESTRUCTIVE_ACTIONS.has(action) && !VISIBLE_REMOVALS.has(action)), []);
});

test('every file-level action in the executor is read-only, additive or reviewed', () => {
  const list = executor.match(/const globalActions = new Set\(\[([\s\S]*?)\]\)/);
  assert.ok(list, 'globalActions not found in code.ts');
  const globalActions = [...list[1].matchAll(/'([\w-]+)'/g)].map((match) => match[1]);
  assert.ok(globalActions.length >= 20);
  const additive = (action) => /^create[A-Z]/.test(action) || action === 'duplicateStyle';
  assert.deepEqual(globalActions.filter((action) =>
    !isReadOnlyAction(action) && !additive(action) && !FILE_WIDE_ACTIONS.has(action) && !DESTRUCTIVE_ACTIONS.has(action)
  ), []);
});
