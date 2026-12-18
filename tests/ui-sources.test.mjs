import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { uiTranslations } from '../ui/i18n/actions.js';
import { translations as settingsTranslations } from '../ui/i18n/settings.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const uiScripts = fs.readdirSync(path.join(root, 'ui'), { recursive: true })
  .filter((file) => file.endsWith('.js') && !file.startsWith('i18n'))
  .map((file) => read(path.join('ui', file)))
  .join('\n');
const html = read('ui.source.html');

test('the UI bundles without warnings', async () => {
  const result = await build({
    entryPoints: [path.join(root, 'ui/main.js')],
    bundle: true, write: false, format: 'iife', target: ['chrome58'], logLevel: 'silent'
  });
  assert.deepEqual(result.warnings.map((warning) => warning.text), []);
});

const collect = (source, pattern) => [...source.matchAll(pattern)].map((match) => match[1]);

for (const [name, tables, usedKeys] of [
  ['settings', settingsTranslations, [
    ...collect(uiScripts, /\bt\(\s*'(settings\.[\w.]+)'/g),
    ...collect(html, /data-i18n(?:-placeholder|-title|-aria-label|-html)?="([\w.]+)"/g)
  ]],
  ['actions', uiTranslations, [
    ...collect(uiScripts, /\btu\(\s*'(actions\.[\w.]+)'/g),
    ...collect(html, /data-i18n-action[\w-]*="(actions\.[\w.]+)"/g)
  ]]
]) {
  test(`every ${name} string exists in all languages`, () => {
    const keys = new Set([...usedKeys, ...Object.values(tables).flatMap(Object.keys)]);
    for (const [locale, table] of Object.entries(tables)) {
      assert.deepEqual([...keys].filter((key) => !(key in table)), [], `missing in ${locale}`);
    }
  });

  test(`${name} translations only use placeholders the English text has`, () => {
    const placeholders = (text) => String(text).match(/\{\w+\}/g) || [];
    for (const [locale, table] of Object.entries(tables)) {
      const broken = Object.keys(table)
        .filter((key) => placeholders(table[key]).some((token) => !placeholders(tables.en[key]).includes(token)));
      assert.deepEqual(broken, [], `unknown placeholders in ${locale}`);
    }
  });
}

test('functions called from inline handlers are exposed on window', () => {
  const called = new Set(
    collect(html + uiScripts, /\son\w+=\\?"([^"]*)"/g)
      .flatMap((handler) => collect(handler, /(?:^|[;\s{(])(?:window\.)?([A-Za-z_]\w*)\(/g))
  );
  const exposed = uiScripts.slice(uiScripts.lastIndexOf('exposeGlobals({'));
  const builtIns = new Set(['if', 'String', 'Number', 'confirm', 'alert', 'encodeURIComponent', 'parseInt']);
  const missing = [...called].filter((name) =>
    !builtIns.has(name)
    && !new RegExp(`window\\.${name}\\s*=`).test(uiScripts)
    && !new RegExp(`\\b${name}\\b`).test(exposed));
  assert.deepEqual(missing, []);
});
