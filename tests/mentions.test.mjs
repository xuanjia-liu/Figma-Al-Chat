// The @mention picker in comment replies, run from ui/main.js itself.
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadUiFunction } from './support/ui-function.mjs';

const people = [
  { handle: 'Ada Lovelace', img_url: 'https://example.test/a.png' },
  { handle: 'Grace Hopper', img_url: '' },
  { handle: 'Alan Turing' }
];

test('typing after @ filters people by handle', () => {
  const filterMentionablePeople = loadUiFunction('filterMentionablePeople');
  // This threw "p.toLowerCase is not a function" on the first letter.
  assert.deepEqual(filterMentionablePeople(people, 'a').map(person => person.handle), ['Ada Lovelace', 'Grace Hopper', 'Alan Turing']);
  assert.deepEqual(filterMentionablePeople(people, 'HOP').map(person => person.handle), ['Grace Hopper']);
  assert.deepEqual(filterMentionablePeople(people, 'zz'), []);
  assert.equal(filterMentionablePeople(people, ''), people);
  assert.deepEqual(filterMentionablePeople([{ img_url: 'x' }, ...people], 'ada').map(person => person.handle), ['Ada Lovelace']);
});

function makeKeyboard(items) {
  const state = { visible: true, selectedIndex: 0, items };
  const chosen = [];
  const handleMentionKeydown = loadUiFunction('handleMentionKeydown', {
    mentionDropdownState: state,
    selectMention: (name) => chosen.push(name),
    updateMentionDropdownHighlight: () => {},
    hideMentionDropdown: () => {
      state.visible = false;
    }
  });
  const press = (key) => handleMentionKeydown({ key, preventDefault() {} }, {}, 'drawer', 'c1');
  return { state, chosen, press };
}

test('Enter and Tab insert the highlighted handle', () => {
  const { chosen, press } = makeKeyboard(people);
  assert.equal(press('ArrowDown'), true);
  assert.equal(press('Enter'), true);
  // This used to pass the whole person, which was inserted as "@[object Object]".
  assert.deepEqual(chosen, ['Grace Hopper']);
  press('ArrowDown');
  press('ArrowDown');
  press('Tab');
  assert.deepEqual(chosen, ['Grace Hopper', 'Alan Turing']);
});

test('the keys do nothing while the list is closed', () => {
  const { state, chosen, press } = makeKeyboard(people);
  state.visible = false;
  assert.equal(press('Enter'), false);
  assert.deepEqual(chosen, []);
});

test('selecting a mention replaces the typed fragment', () => {
  const textarea = {
    value: 'Thanks @gra',
    selection: null,
    setSelectionRange(start, end) {
      this.selection = [start, end];
    },
    focus() {}
  };
  const state = { textarea, cursorPosition: 'Thanks @gra'.length, commentId: 'c1', prefix: 'drawer' };
  const selectMention = loadUiFunction('selectMention', {
    mentionDropdownState: state,
    hideMentionDropdown: () => {},
    autoExpandTextarea: () => {},
    handleCommentAiBtnVisibility: () => {}
  });
  selectMention('Grace Hopper');
  assert.equal(textarea.value, 'Thanks @Grace Hopper ');
  assert.deepEqual(textarea.selection, ['Thanks @Grace Hopper '.length, 'Thanks @Grace Hopper '.length]);
});
