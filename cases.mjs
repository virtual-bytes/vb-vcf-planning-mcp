// Test cases for the planning server, taken from the web tools' own check pages
// (license-check.html and upgrade-check.html) when they are next to this folder, otherwise
// from test/cases.json, a saved copy written by saveCases().
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOLS = join(HERE, '..', '..', 'design', 'tools');
const SAVED = join(HERE, 'test', 'cases.json');
export const fromToolSource = existsSync(join(TOOLS, 'license-check.html'));

function fromCheckPages() {
  const lc = readFileSync(join(TOOLS, 'license-check.html'), 'utf8');
  const ctx = {};
  vm.runInNewContext(lc.slice(lc.indexOf('function row('), lc.indexOf('var close =')) +
    '\nthis.out = JSON.stringify({ license: CASES, own: OWN, cpu: CPUQ });', ctx);
  const c = JSON.parse(ctx.out);
  const uc = readFileSync(join(TOOLS, 'upgrade-check.html'), 'utf8');
  c.paths = [...uc.matchAll(/eq\(U\.findPath\('([\d.]+)', '([\d.]+)'\)(\.length)?, (null|\[[^\]]*\]|\d+)/g)]
    .map((m) => ({ from: m[1], to: m[2], len: !!m[3], want: JSON.parse(m[4].replace(/'/g, '"')) }));
  return c;
}

export function loadCases() { return fromToolSource ? fromCheckPages() : JSON.parse(readFileSync(SAVED, 'utf8')); }
export function saveCases(dir = HERE) {
  const f = join(dir, 'test', 'cases.json');
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(fromCheckPages(), null, 1) + '\n');
  return f;
}
