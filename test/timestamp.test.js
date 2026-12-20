import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { PDF, fakeApi, runAction, spawnAction, stamped, workspace } from './helpers.js';
import { openBundle } from '../src/zip.js';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const exists = (file) => fs.stat(file).then(() => true, () => false);

test('time-stamps each file by its hash, and writes its proof bundle next to it, named after it', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'dist/app.tar.gz': 'binary', 'dist/notes.txt': 'notes', 'src/main.c': 'int main;' });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'dist/*' } });

  assert.equal(run.code, 0, run.log);
  assert.deepEqual(api.calls.map((call) => [call.method, call.path]), [['POST', '/v1/timestamp'], ['POST', '/v1/timestamp']]);
  // Only the hash and the name leave the runner.
  for (const call of api.calls) {
    assert.deepEqual(call.files, []);
    assert.equal(call.headers.authorization, 'Bearer obs_live_testkey');
    assert.match(call.headers['user-agent'], /^obsignus-action\/\d+\.\d+\.\d+$/);
  }
  assert.deepEqual(api.calls.map((call) => call.fields), [
    { sha256: sha256('binary'), filename: 'app.tar.gz' },
    { sha256: sha256('notes'), filename: 'notes.txt' },
  ]);
  const bundle = openBundle(await fs.readFile(ws.file('dist/app.tar.gz.obsignus.zip')));
  assert.equal(bundle.object.name, 'app.tar.gz.tsr');
  assert.ok(await exists(ws.file('dist/notes.txt.obsignus.zip')));
  assert.equal(await fs.readFile(ws.file('dist/app.tar.gz'), 'utf8'), 'binary', 'the file is left unchanged');

  assert.equal(run.outputs.bundles, 'dist/app.tar.gz.obsignus.zip\ndist/notes.txt.obsignus.zip');
  const results = JSON.parse(run.outputs.results);
  assert.deepEqual(results[0], {
    file: 'dist/app.tar.gz', sha256: sha256('binary'), sent: 'hash', bundle: 'dist/app.tar.gz.obsignus.zip',
    timestamp_id: results[0].timestamp_id, time: '2026-12-18T10:00:00Z', level: 'RFC3161', format: 'tsr', test: false,
  });
  assert.match(results[0].timestamp_id, /^ts_\d{20}$/);
  assert.deepEqual(run.errors, []);
  assert.deepEqual(run.warnings, []);
  assert.match(run.log, /^::add-mask::obs_live_testkey$/m);
  assert.match(run.log, /dist\/app\.tar\.gz: time-stamped at 2026-12-18T10:00:00Z, proof bundle dist\/app\.tar\.gz\.obsignus\.zip/);
  assert.match(run.summary, /\| `dist\/app\.tar\.gz` \| `2026-12-18T10:00:00Z` \| `dist\/app\.tar\.gz\.obsignus\.zip` \|/);
  assert.match(run.summary, /Only the SHA-256 hash of each file was sent/);
});

test('runs as the runner starts it, from its entry point', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'report.pdf': PDF });
  const run = await spawnAction(t, { cwd: ws.dir, api, inputs: { files: 'report.pdf', language: 'fr' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls[0].fields.lang, 'fr');
  assert.equal(run.outputs.bundles, 'report.pdf.obsignus.zip');
  assert.ok(await exists(ws.file('report.pdf.obsignus.zip')));
});

test('paths, folders, exclusions and hidden files follow the patterns of files', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, {
    'dist/a.bin': 'a', 'dist/b.map': 'b', 'dist/sub/c.bin': 'c', 'dist/.hidden': 'h', 'docs/guide.md': 'g', 'docs/old/x.md': 'x',
  });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'dist/**\n!dist/*.map\n\ndocs\n!docs/old' } });
  assert.equal(run.code, 0, run.log);
  assert.deepEqual(api.calls.map((call) => call.fields.filename), ['a.bin', 'c.bin', 'guide.md']);
  assert.equal(run.outputs.bundles, 'dist/a.bin.obsignus.zip\ndist/sub/c.bin.obsignus.zip\ndocs/guide.md.obsignus.zip');
});

test('output-dir gathers the proof bundles in a folder it creates', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'dist/a.bin': 'a', 'dist/b.bin': 'b' });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'dist/*', 'output-dir': 'proofs/run-1' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(run.outputs.bundles, 'proofs/run-1/a.bin.obsignus.zip\nproofs/run-1/b.bin.obsignus.zip');
  assert.deepEqual((await fs.readdir(ws.file('proofs/run-1'))).sort(), ['a.bin.obsignus.zip', 'b.bin.obsignus.zip']);
});

test('nothing is sent when a proof bundle would be overwritten, or two would share a name', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'dist/a.bin': 'a', 'dist/b.bin': 'b', 'dist/b.bin.obsignus.zip': 'old proof', 'linux/app': '1', 'mac/app': '2' });

  const overwrite = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'dist/*' } });
  assert.equal(overwrite.code, 1);
  // The bundle of an earlier step is not time-stamped itself, and not overwritten.
  assert.deepEqual(overwrite.errors, [
    'dist/b.bin.obsignus.zip already exists, and a proof bundle is never overwritten. Remove it, or set output-dir to another folder. Nothing was time-stamped.',
  ]);
  assert.equal(await fs.readFile(ws.file('dist/b.bin.obsignus.zip'), 'utf8'), 'old proof');

  const twins = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'linux/app\nmac/app', 'output-dir': 'proofs' } });
  assert.equal(twins.code, 1);
  assert.match(twins.errors[0], /^linux\/app and mac\/app would both have their proof bundle at proofs\/app\.obsignus\.zip\./);
  assert.equal(api.calls.length, 0);
  assert.equal(twins.outputs.bundles, undefined);
});

test('nothing is sent when files matches nothing, names a missing file, or matches more than max-files', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'dist/a.bin': 'a', 'dist/b.bin': 'b', 'dist/c.bin': 'c' });

  const none = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'build/*.zip' } });
  assert.deepEqual(none.errors, ['No file matches the files input: build/*.zip. Nothing was time-stamped.']);

  const missing = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'dist/a.bin\ndist/z.bin' } });
  assert.deepEqual(missing.errors, ['dist/z.bin, in the files input, does not exist.']);

  const many = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'dist/*', 'max-files': '2' } });
  assert.deepEqual(many.errors, [
    'The files input matches 3 files, more than max-files allows (2). Each file uses one time stamp: check the patterns, or raise max-files. Nothing was time-stamped.',
  ]);

  const empty = await runAction(t, { cwd: ws.dir, api, inputs: { files: '' } });
  assert.deepEqual(empty.errors, ['The files input is empty: give the files to time-stamp, one path or pattern per line.']);

  for (const run of [none, missing, many, empty]) assert.equal(run.code, 1);
  assert.equal(api.calls.length, 0);
});

test('an empty file is left out, with a warning', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'dist/a.bin': 'a', 'dist/empty.txt': '' });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'dist/*' } });
  assert.equal(run.code, 0, run.log);
  assert.deepEqual(run.warnings, ['dist/empty.txt is empty: there is nothing to time-stamp, and it was left out.']);
  assert.deepEqual(api.calls.map((call) => call.fields.filename), ['a.bin']);
});

test('timestamped-pdf sends each PDF, and refuses before sending anything what is not one', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, {
    'pdf/devis.pdf': PDF,
    'mixed/devis.pdf': PDF,
    'mixed/notes.txt': 'notes',
    'mixed/locked.pdf': Buffer.concat([PDF, Buffer.from('trailer << /Encrypt 5 0 R >>\n')]),
  });

  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'pdf/*.pdf', 'timestamped-pdf': 'true' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls[0].files[0].name, 'devis.pdf');
  assert.deepEqual(api.calls[0].files[0].content, PDF);
  assert.equal(api.calls[0].fields.sha256, undefined);
  const results = JSON.parse(run.outputs.results);
  assert.equal(results[0].sent, 'file');
  assert.equal(results[0].format, 'pdf');
  const bundle = openBundle(await fs.readFile(ws.file('pdf/devis.pdf.obsignus.zip')));
  assert.equal(bundle.object.name, 'devis-timestamped.pdf');
  assert.match(run.summary, /Each PDF was sent to Obsignus/);

  const refused = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'mixed/*', 'timestamped-pdf': 'true' } });
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.errors, [
    'mixed/locked.pdf is protected with a password, so Obsignus cannot put the time stamp inside it. ' +
    'mixed/notes.txt is not a PDF: only a PDF comes back with the time stamp inside it. ' +
    'Time-stamp it by its hash instead, with timestamped-pdf set to false: a hash has no size limit. Nothing was sent.',
  ]);
  assert.equal(api.calls.length, 1);
});

test('a PDF that Obsignus cannot time-stamp inside comes back in an envelope, with a warning', async (t) => {
  const api = await fakeApi(t, (call) => (call.path === '/v1/timestamp'
    ? stamped({ ...call, files: [{ ...call.files[0], content: Buffer.from('not a readable PDF') }] })
    : undefined));
  const ws = await workspace(t, { 'certified.pdf': PDF });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'certified.pdf', 'timestamped-pdf': 'true' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(JSON.parse(run.outputs.results)[0].format, 'asics');
  assert.match(run.warnings[0], /^Obsignus could not put the time stamp inside certified\.pdf .* certified\.pdf\.asics, an envelope/);
});

test('a test key makes test time stamps, and the run says so', async (t) => {
  const api = await fakeApi(t, (call) => (call.path === '/v1/timestamp' ? stamped(call, { mode: 'test' }) : undefined));
  const ws = await workspace(t, { 'a.txt': 'a' });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'a.txt', 'api-key': 'obs_test_key' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(JSON.parse(run.outputs.results)[0].test, true);
  assert.deepEqual(run.warnings, ['The API key is a test key: its time stamps are test time stamps, which have no value as proof.']);
  assert.match(run.summary, /\*\*Test time stamps\*\*, made with a test API key: they have no value as proof\./);
});

test('a refusal stops the run: the bundles obtained are written, and the rest is listed', async (t) => {
  const api = await fakeApi(t, (call, calls) => (calls.length === 2
    ? { status: 402, body: { error: 'no_seals_left', message: 'No time stamp left.', pricing_url: 'https://obsignus.com/pricing/' } }
    : undefined));
  const ws = await workspace(t, { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c' });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: '*.txt' } });
  assert.equal(run.code, 1);
  assert.equal(api.calls.length, 2, 'the run stops at the refusal');
  assert.deepEqual(run.errors, [
    'The Obsignus account of this API key has no time stamp left. Buy a pack to continue: https://obsignus.com/pricing/ ' +
    '1 file was time-stamped before, and its proof bundle is written. Not time-stamped: b.txt, c.txt.',
  ]);
  assert.equal(run.outputs.bundles, 'a.txt.obsignus.zip');
  assert.ok(await exists(ws.file('a.txt.obsignus.zip')));
  assert.ok(!(await exists(ws.file('b.txt.obsignus.zip'))));
});

test('a refusal about one file names it; an outage is never retried', async (t) => {
  const api = await fakeApi(t, (call) => (call.fields.filename === 'b.pdf'
    ? { status: 503, body: { error: 'timestamp_unavailable', message: 'Unavailable.' } }
    : undefined));
  const ws = await workspace(t, { 'a.pdf': PDF, 'b.pdf': PDF });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: '*.pdf' } });
  assert.equal(run.code, 1);
  assert.equal(api.calls.length, 2);
  assert.deepEqual(run.errors, [
    'Could not time-stamp b.pdf. The time-stamping service is temporarily unavailable, and nothing was counted. Run the ' +
    'workflow again in a few minutes. 1 file was time-stamped before, and its proof bundle is written. Not time-stamped: b.pdf.',
  ]);
});

test('a rate limit is waited out, then the call is sent again', async (t) => {
  const api = await fakeApi(t, (call, calls) => (calls.length === 1
    ? { status: 429, body: { error: 'rate_limited', retry_after: 1 }, headers: { 'retry-after': '1' } }
    : undefined));
  const ws = await workspace(t, { 'a.txt': 'a' });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'a.txt' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls.length, 2);
});

test('a key Obsignus refuses, or no key at all, says where keys are made', async (t) => {
  const api = await fakeApi(t, () => ({ status: 401, body: { error: 'invalid_api_key', message: 'Invalid API key.' } }));
  const ws = await workspace(t, { 'a.txt': 'a', 'b.txt': 'b' });
  const refused = await runAction(t, { cwd: ws.dir, api, inputs: { files: '*.txt' } });
  assert.equal(refused.code, 1);
  assert.equal(api.calls.length, 1);
  assert.deepEqual(refused.errors, [
    'Obsignus did not accept the API key: it may have been revoked or mistyped. Check the secret passed as api-key. Keys are ' +
    'created in the Obsignus dashboard, https://obsignus.com/dashboard/, in the API tab (API keys once the account has one). ' +
    'No proof bundle was written.',
  ]);

  const none = await runAction(t, { cwd: ws.dir, api, inputs: { files: '*.txt', 'api-key': '' } });
  assert.equal(none.code, 1);
  assert.match(none.errors[0], /^The api-key input is empty\. Store your Obsignus API key as a secret of the repository/);
  assert.equal(api.calls.length, 1);
});

test('an unreachable API is said so, and counted nothing', async (t) => {
  const ws = await workspace(t, { 'a.txt': 'a' });
  const run = await runAction(t, { cwd: ws.dir, inputs: { files: 'a.txt' } });
  assert.equal(run.code, 1);
  assert.match(run.errors[0], /^Could not reach Obsignus \(ECONNREFUSED\)\. Check the network of the runner, and run the workflow again\. Nothing was counted\. No proof bundle was written\.$/);
});

test('inputs are checked before anything is read or sent', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'a.txt': 'a' });
  const cases = [
    [{ files: 'a.txt', operation: 'sign' }, 'operation must be timestamp, verify or quota, not "sign".'],
    [{ files: 'a.txt', 'timestamped-pdf': 'yes' }, 'timestamped-pdf must be true or false, not "yes".'],
    [{ files: 'a.txt', language: 'de' }, 'language must be en or fr, not "de".'],
    [{ files: 'a.txt', 'max-files': '0' }, 'max-files must be a whole number of 1 or more, not "0".'],
  ];
  for (const [inputs, error] of cases) {
    const run = await runAction(t, { cwd: ws.dir, api, inputs });
    assert.equal(run.code, 1);
    assert.deepEqual(run.errors, [error]);
  }
  assert.equal(api.calls.length, 0);
});

test('an input the operation does not read is pointed out', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'a.txt': 'a' });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'a.txt', 'documents-dir': 'docs', 'timestamped-pdf': 'false' } });
  assert.equal(run.code, 0, run.log);
  assert.deepEqual(run.warnings, ['The documents-dir input is not used by the timestamp operation: it was ignored.']);
});

test('a bundle that cannot be written where planned is kept in the temporary folder of the runner', async (t) => {
  const ws = await workspace(t, { 'a.txt': 'a' });
  // The place is taken between the checks and the write, by another step for example.
  const api = await fakeApi(t, async (call) => {
    if (call.path !== '/v1/timestamp') return undefined;
    await fs.writeFile(ws.file('a.txt.obsignus.zip'), 'taken');
    return stamped(call);
  });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { files: 'a.txt' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls.length, 1);
  assert.match(run.warnings[0], /^Could not write a\.txt\.obsignus\.zip \(.*\): the proof bundle of a\.txt was saved at .* instead\./);
  const [saved] = JSON.parse(run.outputs.results).map((result) => result.bundle);
  assert.ok(path.isAbsolute(saved) && saved.endsWith('a.txt.obsignus.zip'), saved);
  assert.ok(openBundle(await fs.readFile(saved)), 'the proof is kept whole');
  assert.equal(await fs.readFile(ws.file('a.txt.obsignus.zip'), 'utf8'), 'taken');
});
