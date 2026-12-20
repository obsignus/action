import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { parseCommands, parseOutputs } from './helpers.js';
import { createRuntime } from '../src/runtime.js';

async function files(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsignus-runtime-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { GITHUB_OUTPUT: path.join(dir, 'output'), GITHUB_STEP_SUMMARY: path.join(dir, 'summary') };
}

test('inputs are read as the runner names them, trimmed, line by line or as booleans', () => {
  const runtime = createRuntime({
    env: { 'INPUT_API-KEY': '  obs_test_x \n', INPUT_FILES: 'dist/*\r\n\r\n  !dist/*.map \n', 'INPUT_TIMESTAMPED-PDF': 'True', INPUT_FLAG: 'maybe' },
    write: () => {},
  });
  assert.equal(runtime.input('api-key'), 'obs_test_x');
  assert.equal(runtime.input('language'), '');
  assert.deepEqual(runtime.lines('files'), ['dist/*', '!dist/*.map']);
  assert.equal(runtime.boolean('timestamped-pdf'), true);
  assert.equal(runtime.boolean('output-dir'), false);
  assert.throws(() => runtime.boolean('flag'), /flag must be true or false, not "maybe"\./);
});

test('an output of several lines goes between delimiters, and the summary is appended', async (t) => {
  const env = await files(t);
  const runtime = createRuntime({ env, write: () => {} });
  runtime.setOutput('bundles', 'a.zip\nb.zip');
  runtime.setOutput('verdict', 'intact');
  runtime.summary('### One');
  runtime.summary('### Two');
  assert.deepEqual(parseOutputs(await fs.readFile(env.GITHUB_OUTPUT, 'utf8')), { bundles: 'a.zip\nb.zip', verdict: 'intact' });
  assert.match(await fs.readFile(env.GITHUB_OUTPUT, 'utf8'), /^bundles<<ghadelimiter_[0-9a-f-]{36}\r?\n/);
  assert.equal(await fs.readFile(env.GITHUB_STEP_SUMMARY, 'utf8'), `### One${os.EOL}### Two${os.EOL}`);
});

test('annotations escape what would end a workflow command, and the key is masked', () => {
  let log = '';
  const runtime = createRuntime({ env: {}, write: (text) => { log += text; } });
  runtime.mask('obs_live_secret');
  runtime.error('50% done\nthen: stop', 'a,b:c');
  runtime.warning('plain');
  runtime.info('a line');
  assert.equal(log, [
    '::add-mask::obs_live_secret',
    '::error title=a%2Cb%3Ac::50%25 done%0Athen: stop',
    '::warning::plain',
    'a line',
    '',
  ].join(os.EOL));
  assert.deepEqual(parseCommands(log).map((command) => [command.name, command.props, command.message]), [
    ['add-mask', {}, 'obs_live_secret'],
    ['error', { title: 'a,b:c' }, '50% done\nthen: stop'],
    ['warning', {}, 'plain'],
  ]);
});

test('without the files of the runner, outputs and summary are left out rather than failing', () => {
  const runtime = createRuntime({ env: {}, write: () => {} });
  runtime.setOutput('bundles', 'a.zip');
  runtime.summary('### Nothing');
});
