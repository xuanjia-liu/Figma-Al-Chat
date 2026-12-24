// Saved chats: what the plugin stores when windows save, and how a window follows it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { describeKnownArchives, reconcileChatArchives } from '../ui/features/chat-archives.js';
import { createWorld } from './support/figma-stand-in.mjs';

const KEY = 'figma-chat-archives';
const plain = (value) => JSON.parse(JSON.stringify(value));
const chat = (id, updatedAt, extra = {}) => ({ id, title: `Chat ${id}`, messagesHtml: '', chatHistory: [], createdAt: updatedAt, updatedAt, ...extra });
const ids = (list) => plain(list).map((entry) => entry.id);

const save = async (world, change) => {
  const messages = await world.send({ type: 'save-chat-archives', ...change });
  const saved = messages.find((message) => message.type === 'chat-archives-saved');
  assert.ok(saved, `no answer; got ${messages.map((message) => message.type).join(', ')}`);
  return plain(saved);
};

test('two windows saving their own chats keep both', async () => {
  // Both windows loaded the same list (one chat) when they opened.
  const storage = new Map([[KEY, [chat('old', 100)]]]);
  const first = createWorld({ storage });
  const second = createWorld({ storage });

  await save(first, { upsert: [chat('a', 200)] });
  // The second window does not know about "a". Its whole-list save used to erase it.
  const answer = await save(second, { upsert: [chat('b', 300)], known: { old: 100, b: 300 } });

  assert.deepEqual(ids(storage.get(KEY)), ['b', 'a', 'old']);
  // The answer tells the second window what it is missing.
  assert.deepEqual(answer.ids, ['b', 'a', 'old']);
  assert.deepEqual(ids(answer.archives), ['a']);
});

test('removing a chat in one window leaves the chats of the other alone', async () => {
  const storage = new Map([[KEY, [chat('old', 100)]]]);
  const first = createWorld({ storage });
  const second = createWorld({ storage });
  await save(first, { upsert: [chat('a', 200)] });
  await save(second, { remove: ['old'] });
  assert.deepEqual(ids(storage.get(KEY)), ['a']);
});

test('two saves in a row from one window are both applied', async () => {
  const world = createWorld({ storage: new Map([[KEY, []]]) });
  // Neither is awaited before the next is sent: the handler is async and they overlap.
  const pending = [
    world.deliver({ type: 'save-chat-archives', saveId: 1, upsert: [chat('a', 100)] }),
    world.deliver({ type: 'save-chat-archives', saveId: 2, upsert: [chat('b', 200)] }),
    world.deliver({ type: 'save-chat-archives', saveId: 3, remove: ['a'], upsert: [chat('c', 300)] })
  ];
  await Promise.all(pending);
  assert.deepEqual(ids(world.stored.get(KEY)), ['c', 'b']);
  const answers = plain(world.posted).filter((message) => message.type === 'chat-archives-saved');
  assert.deepEqual(answers.map((message) => message.saveId), [1, 2, 3]);
});

test('saving a chat again replaces the stored copy', async () => {
  const world = createWorld({ storage: new Map([[KEY, [chat('a', 100, { title: 'Before' })]]]) });
  await save(world, { upsert: [chat('a', 250, { title: 'After' })] });
  assert.deepEqual(plain(world.stored.get(KEY)).map((entry) => [entry.id, entry.title, entry.updatedAt]), [['a', 'After', 250]]);
});

test('above the limit, the chats used longest ago are dropped', async () => {
  const { plugin } = createWorld();
  // "first" was created long ago but used last; it used to be the one dropped.
  const stored = [chat('first', 900, { createdAt: 1 }), chat('second', 200), chat('third', 300)];
  const merged = plugin.mergeChatArchives(stored, { upsert: [chat('new', 1000)], limit: 3 });
  assert.deepEqual(ids(merged), ['new', 'first', 'third']);
});

test('the chat being saved is never the one dropped', async () => {
  const { plugin } = createWorld();
  // Saving an old chat's title does not change when it was used.
  const stored = [chat('a', 500), chat('b', 400), chat('c', 300)];
  const merged = plugin.mergeChatArchives(stored, { upsert: [chat('ancient', 1)], limit: 3 });
  assert.deepEqual(ids(merged), ['a', 'b', 'ancient']);
});

test('a list without a limit, or with odd entries, is merged as it is', async () => {
  const { plugin } = createWorld();
  assert.deepEqual(ids(plugin.mergeChatArchives([chat('a', 1), null, { title: 'no id' }, chat('b', 2)], {})), ['b', 'a']);
  assert.deepEqual(ids(plugin.mergeChatArchives(undefined, { upsert: [chat('a', 1)] })), ['a']);
  assert.deepEqual(ids(plugin.mergeChatArchives('corrupt', { remove: ['x'] })), []);
});

// --- The window's side ---

test('a window describes its chats by id and version', () => {
  assert.deepEqual(describeKnownArchives([chat('a', 100), chat('b', 200)]), { a: 100, b: 200 });
  assert.deepEqual(describeKnownArchives([]), {});
});

test('a window takes in what other windows saved and drops what is gone', () => {
  const mine = [chat('a', 100, { messagesHtml: '<img src="data:…">' }), chat('b', 200), chat('gone', 50)];
  const { archives, changed } = reconcileChatArchives(mine, {
    ids: ['theirs', 'b', 'a'],
    archives: [chat('theirs', 300), chat('b', 250, { title: 'Renamed elsewhere' })]
  });
  assert.equal(changed, true);
  assert.deepEqual(archives.map((entry) => [entry.id, entry.title]), [['a', 'Chat a'], ['b', 'Renamed elsewhere'], ['theirs', 'Chat theirs']]);
  assert.equal(archives[0], mine[0], 'a chat nobody else touched keeps this window\'s copy, with its images');
});

test('the open chat is kept as it is, whatever another window did', () => {
  const mine = [chat('open', 100), chat('other', 200)];
  const removedElsewhere = reconcileChatArchives(mine, { ids: ['other'], archives: [] }, 'open');
  assert.deepEqual(removedElsewhere.archives.map((entry) => entry.id), ['open', 'other']);
  assert.equal(removedElsewhere.changed, false);

  const changedElsewhere = reconcileChatArchives(mine, { ids: ['open', 'other'], archives: [chat('open', 900, { title: 'Theirs' })] }, 'open');
  assert.equal(changedElsewhere.archives[0], mine[0]);
  assert.equal(changedElsewhere.changed, false);
});

test('nothing changes when the window already matches storage', () => {
  const mine = [chat('a', 100), chat('b', 200)];
  const result = reconcileChatArchives(mine, { ids: ['b', 'a'], archives: [] });
  assert.equal(result.changed, false);
  assert.deepEqual(result.archives, mine);
});

test('the UI sends changes to the archive, never its whole list', () => {
  const source = fs.readFileSync(fileURLToPath(new URL('../ui/main.js', import.meta.url)), 'utf8');
  const saves = [...source.matchAll(/type: 'save-chat-archives',([\s\S]{0,400}?)\}\s*\}, '\*'\)/g)].map((match) => match[1]);
  assert.equal(saves.length, 1, 'one place builds the save message');
  assert.match(saves[0], /upsert:/);
  assert.match(saves[0], /remove/);
  assert.doesNotMatch(saves[0], /\barchives:/);
});
