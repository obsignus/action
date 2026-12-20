import assert from 'node:assert/strict';
import { test } from 'node:test';

import { QUOTA, fakeApi, runAction, workspace } from './helpers.js';
import { remainingOf } from '../src/quota.js';

test('quota reads the balance of the key, for free, and gives it as outputs', async (t) => {
  const api = await fakeApi(t);
  const ws = await workspace(t);
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'quota' } });
  assert.equal(run.code, 0, run.log);
  assert.deepEqual(api.calls.map((call) => [call.method, call.path]), [['GET', '/v1/quota']]);
  assert.equal(run.outputs.remaining, '41');
  assert.deepEqual(JSON.parse(run.outputs.results), QUOTA);
  assert.match(run.log, /This key may make 41 more time stamps; those bought are valid until 2027-12-18T10:00:00Z\./);
  assert.match(run.summary, /### Obsignus balance/);
});

test('the balance of a test key is the test time stamps left today', async (t) => {
  const api = await fakeApi(t, () => ({ body: { ...QUOTA, mode: 'test' } }));
  const ws = await workspace(t);
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'quota', 'api-key': 'obs_test_key' } });
  assert.equal(run.code, 0, run.log);
  assert.equal(run.outputs.remaining, '47');
  assert.match(run.log, /This test key may make 47 more test time stamps today, until 2026-12-21T00:00:00Z\./);
});

test('the balance adds the time stamps bought, the free ones still valid and those of the period', () => {
  assert.equal(remainingOf({ mode: 'live', credits: { remaining: 10 }, trial: { remaining: 5, expired: false }, period: null }), 15);
  assert.equal(remainingOf({ mode: 'live', credits: { remaining: 10 }, trial: { remaining: 5, expired: true }, period: null }), 10);
  assert.equal(remainingOf({ mode: 'live', credits: { remaining: 0 }, trial: null, period: { end: 'x' }, remaining: 80 }), 80);
  assert.equal(remainingOf({ mode: 'test', test: { daily_limit: 50, used_today: 12 } }), 38);
  assert.equal(remainingOf({}), 0);
});

test('a refusal of the quota route is worded like the others', async (t) => {
  const api = await fakeApi(t, () => ({ status: 401, body: { error: 'invalid_api_key' } }));
  const ws = await workspace(t);
  const run = await runAction(t, { cwd: ws.dir, api, inputs: { operation: 'quota', files: 'dist/*' } });
  assert.equal(run.code, 1);
  assert.deepEqual(run.warnings, ['The files input is not used by the quota operation: it was ignored.']);
  assert.match(run.errors[0], /^Obsignus did not accept the API key/);
});
