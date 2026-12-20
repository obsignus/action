// The step: reads the inputs, runs the operation, and turns any failure into an error
// annotation and a failed step.
import { createRequire } from 'node:module';

import { ApiError, DEFAULT_BASE_URL, createClient } from './api.js';
import { NO_KEY, apiErrorText, networkErrorText } from './messages.js';
import { readQuota } from './quota.js';
import { InputError, createRuntime } from './runtime.js';
import { timestampFiles } from './timestamp.js';
import { verifyFiles } from './verify.js';

export const { version } = createRequire(import.meta.url)('../package.json');

const OPERATIONS = { timestamp: timestampFiles, verify: verifyFiles, quota: readQuota };

// The inputs each operation reads: another one set by the workflow is pointed out.
export const USED = {
  timestamp: ['files', 'timestamped-pdf', 'language', 'output-dir', 'max-files'],
  verify: ['files', 'documents-dir'],
  quota: [],
};
// The inputs a workflow sets only for an operation that reads them. max-files is left out:
// it always has a value, its default.
export const OPTIONAL = ['files', 'timestamped-pdf', 'language', 'output-dir', 'documents-dir'];

/**
 * Runs the action and resolves to its exit code.
 *   env: the environment of the step (inputs, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY);
 *        OBSIGNUS_API_URL replaces the API root, for the tests
 *   cwd: the folder the paths of the inputs are relative to, the workspace
 */
export async function main({ env = process.env, cwd = process.cwd(), write } = {}) {
  const runtime = createRuntime({ env, write });
  try {
    const apiKey = runtime.input('api-key');
    if (apiKey === '') throw new Error(NO_KEY);
    runtime.mask(apiKey);
    const operation = runtime.input('operation') || 'timestamp';
    const run = Object.hasOwn(OPERATIONS, operation) ? OPERATIONS[operation] : undefined;
    if (!run) throw new Error(`operation must be timestamp, verify or quota, not "${operation}".`);
    for (const name of OPTIONAL) {
      const value = runtime.input(name);
      if (value !== '' && !(name === 'timestamped-pdf' && value.toLowerCase() === 'false') && !USED[operation].includes(name)) {
        runtime.warning(`The ${name} input is not used by the ${operation} operation: it was ignored.`);
      }
    }
    const api = createClient({
      apiKey,
      baseUrl: env.OBSIGNUS_API_URL || DEFAULT_BASE_URL,
      userAgent: `obsignus-action/${version}`,
    });
    await run({ runtime, api, cwd, env });
    return 0;
  } catch (error) {
    let text;
    if (error instanceof ApiError) {
      text = apiErrorText(error);
    } else if (networkErrorText(error, { spends: false })) {
      text = networkErrorText(error, { spends: false });
    } else if (error instanceof InputError || error?.constructor === Error) {
      text = error.message;
    } else {
      // A fault of the action itself: its trace helps the report.
      runtime.info(String(error?.stack ?? error));
      text = `The action failed unexpectedly: ${error?.message ?? error}. Please report it at https://github.com/obsignus/action/issues.`;
    }
    runtime.error(text);
    return 1;
  }
}
