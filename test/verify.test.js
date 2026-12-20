import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { PDF, REPORT, TOKEN, TSR, fakeApi, makeBundle, makeEnvelope, makeZip, runAction, workspace } from './helpers.js';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

const hashBundle = (document) => makeBundle({ object: `${document}.tsr`, content: TSR, document, format: 'tsr' });

const MISMATCH = {
  ...REPORT, verdict: 'invalid', reason: 'digest_mismatch',
  timestamps: [{ ...REPORT.timestamps[0], verdict: 'invalid', valid: false }],
};

test('a proof bundle of a hash is checked with its file, found next to it: only the token and the hash are sent', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'dist/app.tar.gz': 'binary', 'dist/app.tar.gz.obsignus.zip': hashBundle('app.tar.gz') });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'dist/*.obsignus.zip' } });

  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls.length, 1);
  const [call] = api.calls;
  assert.equal(call.path, '/v1/verify');
  assert.deepEqual(call.fields, { sha256: sha256('binary') });
  assert.deepEqual(call.files.map((file) => [file.field, file.name]), [['signature', 'app.tar.gz.tsr']]);
  assert.deepEqual(call.files[0].content, TSR);

  assert.equal(run.outputs.verdict, 'intact');
  const [result] = JSON.parse(run.outputs.results);
  assert.deepEqual(result.checked, { proof: 'dist/app.tar.gz.obsignus.zip', kind: 'bundle', document: 'dist/app.tar.gz', sent: 'hash' });
  assert.equal(result.verdict, 'intact');
  assert.match(run.log, /dist\/app\.tar\.gz\.obsignus\.zip: intact\. Time stamp of 2026-12-18T10:00:00Z, qualified\. File checked: dist\/app\.tar\.gz\./);
  assert.match(run.summary, /\| `dist\/app\.tar\.gz\.obsignus\.zip` \| `dist\/app\.tar\.gz` \| intact \| `2026-12-18T10:00:00Z` \| yes \|/);
  assert.deepEqual(run.errors, []);
});

test('documents-dir names the folder of the files, when the proofs are kept apart', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'dist/app.tar.gz': 'binary', 'proofs/app.tar.gz.obsignus.zip': hashBundle('app.tar.gz') });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'proofs/*', 'documents-dir': 'dist' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls[0].fields.sha256, sha256('binary'));
  assert.equal(JSON.parse(run.outputs.results)[0].checked.document, 'dist/app.tar.gz');
});

test('a bundle under the name Obsignus gives it is checked too, with the file named in its journal', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'devis.pdf': PDF, 'obsignus-ts_0123.zip': hashBundle('devis.pdf') });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'obsignus-*.zip' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls[0].fields.sha256, sha256(PDF));
});

test('a file that changed fails the step, and every other proof is still checked', async (t) => {
  const api = await fakeApi(t, (call) => (call.fields.sha256 === sha256('changed') ? { body: MISMATCH } : undefined));
  const ws = await workspace(t, {
    'a.txt': 'changed', 'a.txt.obsignus.zip': hashBundle('a.txt'),
    'b.txt': 'b', 'b.txt.obsignus.zip': hashBundle('b.txt'),
  });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: '*.obsignus.zip' } });
  assert.equal(run.code, 1);
  assert.equal(api.calls.length, 2);
  assert.equal(run.outputs.verdict, 'invalid');
  assert.match(run.log, /a\.txt\.obsignus\.zip: invalid\. a\.txt is not the file that was time-stamped: it changed since, or it is another file\./);
  assert.deepEqual(run.errors, ['Of 2 proofs, not intact: a.txt.obsignus.zip.']);
});

test('a proof whose file is missing is not checked, and says where the file was looked for', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'proofs/a.txt.obsignus.zip': hashBundle('a.txt'), 'b.txt': 'b', 'b.txt.obsignus.zip': hashBundle('b.txt') });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: '**/*.obsignus.zip' } });
  assert.equal(run.code, 1);
  assert.equal(api.calls.length, 1);
  assert.deepEqual(run.errors, [
    'proofs/a.txt.obsignus.zip time-stamps a.txt by its hash, and there is no proofs/a.txt. Put a.txt next to the proof, or set documents-dir to the folder that holds it. Only its SHA-256 hash is sent.',
    'Of 2 proofs, not checked: proofs/a.txt.obsignus.zip.',
  ]);
  // The proof checked is still reported, with no verdict for the step as a whole.
  assert.equal(run.outputs.verdict, '');
  assert.match(run.summary, /Not checked:\n\n- `proofs\/a\.txt\.obsignus\.zip`: proofs\/a\.txt\.obsignus\.zip time-stamps a\.txt/);
});

test('the bundle of a time-stamped PDF sends that PDF, which carries its time stamp', async (t) => {
  const api = await fakeApi(t);
  const stampedPdf = Buffer.concat([PDF, Buffer.from('% time-stamped\n')]);
  const ws = await workspace(t, {
    'devis.pdf.obsignus.zip': makeBundle({ object: 'devis-timestamped.pdf', content: stampedPdf, document: 'devis.pdf', format: 'pdf' }),
  });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'devis.pdf.obsignus.zip' } });
  assert.equal(run.code, 0, run.log);
  assert.deepEqual(api.calls[0].files.map((file) => [file.field, file.name]), [['file', 'devis-timestamped.pdf']]);
  assert.deepEqual(api.calls[0].files[0].content, stampedPdf);
  assert.deepEqual(JSON.parse(run.outputs.results)[0].checked, {
    proof: 'devis.pdf.obsignus.zip', kind: 'bundle', document: 'devis-timestamped.pdf, in the bundle', sent: 'file',
  });
});

test('an envelope is checked with the file next to it, or else with the copy it holds', async (t) => {
  const api = await fakeApi(t);
  const asics = makeBundle({ object: 'plan.dwg.asics', content: makeEnvelope('plan.dwg', 'drawing'), document: 'plan.dwg', format: 'asics' });
  const ws = await workspace(t, { 'here/plan.dwg': 'drawing', 'here/plan.dwg.obsignus.zip': asics, 'alone/plan.dwg.obsignus.zip': asics, 'alone/x.asics': makeEnvelope('x.bin', 'x') });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'here/*.zip\nalone/*' } });
  assert.equal(run.code, 0, run.log);
  const checked = JSON.parse(run.outputs.results).map((result) => result.checked);
  assert.deepEqual(checked, [
    { proof: 'alone/plan.dwg.obsignus.zip', kind: 'bundle', document: 'plan.dwg, in the envelope plan.dwg.asics', sent: 'hash' },
    { proof: 'alone/x.asics', kind: 'envelope', document: 'x.bin, in the envelope', sent: 'hash' },
    { proof: 'here/plan.dwg.obsignus.zip', kind: 'bundle', document: 'here/plan.dwg', sent: 'hash' },
  ]);
  assert.deepEqual(api.calls.map((call) => call.fields.sha256), [sha256('drawing'), sha256('x'), sha256('drawing')]);
  assert.deepEqual(api.calls[1].files[0].content, TOKEN);
});

test('a .tsr proof is checked with the file it is named after', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'devis.pdf': PDF, 'devis.pdf.tsr': TSR, 'token.der': TSR });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'devis.pdf.tsr' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(api.calls[0].fields.sha256, sha256(PDF));

  const unnamed = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'token.der' } });
  assert.equal(unnamed.code, 1);
  assert.equal(unnamed.errors[0], 'token.der is a time-stamp proof: name it after the file it time-stamps, followed by .tsr, so that the file can be found.');
});

test('what is not a proof is said so, and nothing is sent for it', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'notes.txt': 'notes', 'release.zip': makeZip({ 'app.exe': 'MZ' }), 'broken.zip': Buffer.from('PK\x03\x04broken') });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: '*' } });
  assert.equal(run.code, 1);
  assert.equal(api.calls.length, 0);
  assert.deepEqual(run.errors, [
    'broken.zip cannot be opened: The archive has no central directory. Give it as it was received.',
    'notes.txt is not a proof bundle, a time-stamped PDF, an .asics envelope or a .tsr proof.',
    'release.zip is a ZIP archive, but not an Obsignus proof bundle or an .asics envelope.',
    'Of 3 proofs, not checked: broken.zip, notes.txt, release.zip.',
  ]);
});

test('a refused key stops the verification at once', async (t) => {
  const api = await fakeApi(t, () => ({ status: 401, body: { error: 'invalid_api_key' } }));
  const ws = await workspace(t, { 'a.txt': 'a', 'a.txt.obsignus.zip': hashBundle('a.txt'), 'b.txt': 'b', 'b.txt.obsignus.zip': hashBundle('b.txt') });
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: '*.zip' } });
  assert.equal(run.code, 1);
  assert.equal(api.calls.length, 1);
  assert.equal(run.errors.length, 1);
  assert.match(run.errors[0], /^Obsignus did not accept the API key: .* 1 proof was not verified\.$/);
});

test('test time stamps are pointed out, and a plain PDF has no time stamp', async (t) => {
  const test = { ...REPORT, timestamps: [{ ...REPORT.timestamps[0], qualified: false, test: true }] };
  const unsigned = { ...REPORT, verdict: 'unsigned', proof: null, format: 'pdf', timestamps: [] };
  const api = await fakeApi(t, (call) => (call.files.some((file) => file.field === 'file') ? { body: unsigned } : { body: test }));
  const ws = await workspace(t, { 'a.txt': 'a', 'a.txt.obsignus.zip': hashBundle('a.txt'), 'plain.pdf': PDF });

  const testRun = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'a.txt.obsignus.zip' } });
  assert.equal(testRun.code, 0, testRun.log);
  assert.match(testRun.log, /intact\. Time stamp of 2026-12-18T10:00:00Z, a test time stamp, with no value as proof\./);
  assert.deepEqual(testRun.warnings, ['Some proofs hold test time stamps, made with a test API key: they have no value as proof.']);

  const plain = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'plain.pdf' } });
  assert.equal(plain.code, 1);
  assert.equal(plain.outputs.verdict, 'unsigned');
  assert.match(plain.log, /plain\.pdf: no time stamp was found in it\./);
});

test('documents-dir must be a folder, and files must name proofs', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t, { 'a.txt.obsignus.zip': hashBundle('a.txt') });
  const noFolder = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: '*.zip', 'documents-dir': 'dist' } });
  assert.deepEqual(noFolder.errors, ['documents-dir, dist, is not a folder. Nothing was verified.']);
  const none = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'proofs/*.zip' } });
  assert.deepEqual(none.errors, ['No file matches the files input: proofs/*.zip. Nothing was verified.']);
  const ignored = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'verify', files: 'none.zip', 'output-dir': 'proofs' } });
  assert.deepEqual(ignored.warnings, ['The output-dir input is not used by the verify operation: it was ignored.']);
  assert.equal(api.calls.length, 0);
});
