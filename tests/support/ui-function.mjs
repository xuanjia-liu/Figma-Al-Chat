// Pulls one function out of ui/main.js so it can be run on its own. main.js is a single browser
// script that cannot be imported in Node; the functions tested this way only need a few helpers,
// which the test passes in as `scope`.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(fileURLToPath(new URL('../../ui/main.js', import.meta.url)), 'utf8');

/**
 * @param {string} name a function declared in main.js as `function name(` at any indent
 * @param {Record<string, unknown>} [scope] the outer names the function uses
 */
export function loadUiFunction(name, scope = {}) {
  const match = new RegExp(`^([ \\t]*)(async )?function ${name}\\(`, 'm').exec(source);
  if (!match) throw new Error(`function ${name} was not found in ui/main.js`);
  // The function ends at the first closing brace at its own indent.
  const end = source.indexOf(`\n${match[1]}}\n`, match.index);
  if (end < 0) throw new Error(`the end of ${name} was not found`);
  const body = source.slice(match.index, end + match[1].length + 2);
  return new Function(...Object.keys(scope), `${body}\nreturn ${name};`)(...Object.values(scope));
}
