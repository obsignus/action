// What action.yml, the code, the README, the changelog and the workflows must agree on.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { OPTIONAL, USED } from '../src/main.js';
import { DEFAULT_MAX_FILES } from '../src/timestamp.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');

// A Windows checkout may turn the line endings into CRLF.
const read = async (file) => (await fs.readFile(new URL(`../${file}`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');

// Reads the subset of YAML that action.yml is written in: nested keys, plain and quoted
// values, and folded descriptions (>-).
function parseYaml(text) {
  const root = {};
  const stack = [{ indent: -1, node: root }];
  let folded = null;
  for (const raw of text.split(/\r?\n/)) {
    const indent = raw.search(/\S/);
    if (folded) {
      if (indent === -1 || indent > folded.indent) {
        if (indent !== -1) folded.parts.push(raw.trim());
        continue;
      }
      folded.node[folded.key] = folded.parts.join(' ');
      folded = null;
    }
    if (indent === -1 || raw.trim().startsWith('#')) continue;
    const match = raw.trim().match(/^([A-Za-z0-9_-]+):(?:\s+(.*))?$/);
    assert.ok(match, `action.yml has a line this test cannot read: ${raw}`);
    const [, key, value = ''] = match;
    while (stack.at(-1).indent >= indent) stack.pop();
    const parent = stack.at(-1).node;
    if (value === '') {
      parent[key] = {};
      stack.push({ indent, node: parent[key] });
    } else if (value === '>-') {
      folded = { node: parent, key, indent, parts: [] };
    } else {
      parent[key] = value.replace(/^'(.*)'$/, '$1');
    }
  }
  if (folded) folded.node[folded.key] = folded.parts.join(' ');
  return root;
}

const action = parseYaml(await read('action.yml'));
const readme = await read('README.md');

// The rows of the table that follows a heading of the README, as arrays of cells.
function tableAfter(heading) {
  const start = readme.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, heading);
  const rows = [];
  for (const line of readme.slice(start + heading.length + 2).split(/\r?\n/)) {
    if (line.startsWith('|')) rows.push(line.slice(1, -1).split('|').map((cell) => cell.trim()));
    else if (rows.length > 0) break;
  }
  // Without the header and the line under it.
  return rows.slice(2);
}

const unquote = (cell) => cell.replace(/^`(.*)`$/, '$1');

test('the action runs its sources with the node24 runtime, and depends on nothing', async () => {
  assert.equal(action.runs.using, 'node24');
  assert.equal(action.runs.main, 'src/index.js');
  await fs.access(new URL(`../${action.runs.main}`, import.meta.url));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.private, true);
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  // The runner gives no node_modules: every import is a built-in module or a source file.
  for (const file of await fs.readdir(new URL('../src/', import.meta.url))) {
    const source = await read(`src/${file}`);
    const imports = /^(?:import|export)\b[^;]*?\bfrom\s+'([^']+)'|^import\s+'([^']+)'|\bimport\(\s*'([^']+)'|createRequire\([^)]*\)\(\s*'([^']+)'/gm;
    for (const match of source.matchAll(imports)) {
      const from = match.slice(1).find(Boolean);
      assert.match(from, /^(node:|\.\/|\.\.\/package\.json$)/, `${file} imports ${from}`);
    }
  }
});

test('the Marketplace can list the action', () => {
  assert.equal(action.name, 'Obsignus');
  // The Marketplace shows the description on one line, and refuses a long one.
  assert.ok(action.description.length <= 125, `description is ${action.description.length} characters long`);
  assert.equal(action.branding.icon, 'clock');
  assert.ok(['white', 'black', 'yellow', 'blue', 'green', 'orange', 'red', 'purple', 'gray-dark'].includes(action.branding.color));
});

test('action.yml, the code and the README name the same inputs, with the same defaults', async () => {
  const inputs = Object.keys(action.inputs);
  const rows = tableAfter('## Inputs');
  assert.deepEqual(rows.map(([name]) => unquote(name)), inputs);
  for (const [name, byDefault] of rows) {
    const input = action.inputs[unquote(name)];
    if (input.required === 'true') assert.equal(byDefault, 'required', name);
    else if (input.default !== undefined) assert.equal(byDefault, `\`${input.default}\``, name);
    else assert.doesNotMatch(byDefault, /`/, name);
  }
  assert.equal(action.inputs['max-files'].default, String(DEFAULT_MAX_FILES));

  let read_ = new Set();
  for (const file of await fs.readdir(new URL('../src/', import.meta.url))) {
    const source = await read(`src/${file}`);
    for (const [, name] of source.matchAll(/runtime\.(?:input|lines|boolean)\('([a-z-]+)'\)/g)) read_.add(name);
  }
  read_ = [...read_].sort();
  assert.deepEqual(read_, [...inputs].sort());
  for (const name of [...OPTIONAL, ...Object.values(USED).flat()]) assert.ok(inputs.includes(name), name);
  assert.deepEqual(Object.keys(USED).sort(), ['quota', 'timestamp', 'verify']);
});

test('action.yml, the code and the README name the same outputs', async () => {
  const outputs = Object.keys(action.outputs);
  assert.deepEqual(tableAfter('## Outputs').map(([name]) => unquote(name)), outputs);
  const set = new Set();
  for (const file of await fs.readdir(new URL('../src/', import.meta.url))) {
    const source = await read(`src/${file}`);
    for (const [, name] of source.matchAll(/runtime\.setOutput\('([a-z]+)'/g)) set.add(name);
  }
  assert.deepEqual([...set].sort(), [...outputs].sort());
});

test('the README uses the tags of this version, and the changelog has its section', async () => {
  // The examples follow the tag of the major version, v1; the pinning example names this one.
  const major = `v${pkg.version.split('.')[0]}`;
  const used = [...readme.matchAll(/obsignus\/action@([^\s`]+)/g)].map((match) => match[1]);
  assert.ok(used.includes(major));
  assert.deepEqual(used.filter((ref) => ![major, `v${pkg.version}`, '<SHA>'].includes(ref)), []);
  assert.match(readme, new RegExp(`# v${pkg.version.replaceAll('.', '\\.')}\``));
  assert.match(await read('CHANGELOG.md'), new RegExp(`^## ${pkg.version.replaceAll('.', '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)$`, 'm'));
});

test('the workflows pin every action to the SHA of its commit', async () => {
  for (const file of await fs.readdir(new URL('../.github/workflows/', import.meta.url))) {
    const workflow = await read(`.github/workflows/${file}`);
    for (const [line, ref] of workflow.matchAll(/uses:\s*(\S+)[^\n]*/g)) {
      assert.match(ref, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${file}: ${line}`);
      assert.match(line, /# v\d+\.\d+\.\d+$/, `${file}: ${line}`);
    }
  }
});

test('the texts keep to what Obsignus says of itself', async () => {
  const texts = [await read('action.yml'), pkg.description, readme, await read('CHANGELOG.md')];
  for (const text of texts) {
    // No price, no seal, and the provider is not named.
    assert.doesNotMatch(text, /€|\bEUR\b|\$\s?\d|\bseal|Certigna/i, text.slice(0, 80));
    // English as the site writes it: no straight ellipsis, no em dash, curly apostrophes.
    assert.doesNotMatch(text, /\.\.\.|—|[a-z]'[a-z]/i, text.slice(0, 80));
  }
  assert.match(readme, /qualified trust service provider under the EU eIDAS regulation/);
  assert.match(readme, /the document does not have to leave the runner/);
  assert.match(readme, /It is not a signature/);
});
