// What a refusal of the Obsignus API means, said in the log of the workflow: the text must
// tell what to change, or that the step can simply run again later.

// The tab is "API" until the account has a key, "API keys" after: no anchor opens both.
export const KEYS_URL = 'https://obsignus.com/dashboard/';
const KEYS_PLACE = `in the Obsignus dashboard, ${KEYS_URL}, in the API tab (API keys once the account has one)`;
const PRICING_URL = 'https://obsignus.com/pricing/';
const SUPPORT = 'contact@obsignus.com';

export const NO_KEY =
  'The api-key input is empty. Store your Obsignus API key as a secret of the repository, OBSIGNUS_API_KEY for ' +
  'example, and pass it as api-key. A workflow run for a pull request from a fork gets no secret. ' +
  `Keys are created ${KEYS_PLACE}.`;

// A table entry for a value from the API, never a property every object inherits.
const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

// The pricing page the API names in a refusal, when it is one of Obsignus.
const pricing = (body) =>
  typeof body.pricing_url === 'string' && /^https:\/\/obsignus\.com\//.test(body.pricing_url) ? body.pricing_url : PRICING_URL;

const BAD_KEY =
  `Obsignus did not accept the API key: it may have been revoked or mistyped. Check the secret passed as api-key. Keys are created ${KEYS_PLACE}.`;

// After these, no other request of the run can succeed: the step stops at once.
export const STOP_CODES = new Set(['missing_api_key', 'invalid_api_key', 'no_seals_left', 'trial_exhausted', 'trial_expired', 'test_daily_limit']);

// One entry per code of the `error` field, as text or built from the response body. The
// codes a correct request of this action cannot meet (a malformed field, both the file and
// its hash) are left to the message of the API.
const MESSAGES = {
  missing_api_key: BAD_KEY,
  invalid_api_key: BAD_KEY,
  no_seals_left: (body) => `The Obsignus account of this API key has no time stamp left. Buy a pack to continue: ${pricing(body)}`,
  trial_exhausted: (body) => `The free time stamps of this Obsignus account are used up. Buy a pack to continue: ${pricing(body)}`,
  trial_expired: (body) => `The free time stamps of this Obsignus account have expired. Buy a pack to continue: ${pricing(body)}`,
  test_daily_limit: (body) =>
    `This test key has made the ${Number.isInteger(body.limit) ? `${body.limit} ` : ''}test time stamps it may make in a day. ` +
    `It can time-stamp again after midnight UTC${typeof body.reset_at === 'string' ? ` (${body.reset_at})` : ''}.`,
  rate_limited: (body, retryAfter) =>
    `Obsignus asks to slow down: another workflow may be using the same API key. Run this one again in ${retryAfter} seconds or more.`,
  file_empty: 'The file is empty.',
  file_too_large: 'The file is larger than the 25 MB Obsignus accepts.',
  pdf_unreadable: 'Obsignus cannot read this PDF: it may be damaged or incomplete.',
  pdf_encrypted:
    'This PDF is protected with a password, so the time stamps inside it cannot be read. Verify its .asics envelope instead, or the PDF with its .tsr proof.',
  signature_unreadable: 'The time-stamp proof cannot be read: give the .tsr file as it was received.',
  unsupported_digest_algorithm: 'This proof covers a hash other than SHA-256, so it cannot be checked with the hash the action computes.',
  container_unreadable: 'This file does not open as an .asics envelope: give the envelope as it was received.',
  container_too_large: 'The file in this envelope is larger than the 25 MB Obsignus verifies.',
  timestamp_unavailable: 'The time-stamping service is temporarily unavailable, and nothing was counted. Run the workflow again in a few minutes.',
  service_unavailable: 'Obsignus is temporarily unavailable, and nothing was counted. Run the workflow again in a few minutes.',
  internal_error: `Obsignus met an internal error, and nothing was counted. Run the workflow again; if it happens again, report it to ${SUPPORT}.`,
  not_found: 'Obsignus does not offer this at the moment. Use a later version of obsignus/action, or try again later.',
};

/**
 * The text of an ApiError. An operation words a code itself through `overrides`, when the
 * general text would point at the wrong fix.
 */
export function apiErrorText(error, overrides = {}) {
  const { status, body, code, retryAfter } = error;
  const message = own(overrides, code) ?? own(MESSAGES, code);
  if (message) return typeof message === 'function' ? message(body, retryAfter) : message;
  if (status === 401) return BAD_KEY;
  if (status >= 500) return 'Obsignus is temporarily unavailable: run the workflow again in a few minutes.';
  const said = typeof body.message === 'string' && body.message.trim() ? `: ${body.message.trim().slice(0, 300)}` : '.';
  return code ? `Obsignus refused the request (${code})${said}` : `Obsignus returned HTTP ${status}${said}`;
}

// The connection was never made: nothing reached Obsignus.
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

/**
 * The text of an error of fetch, or null when it is not one. `spends` says whether the
 * request may have spent a time stamp.
 */
export function networkErrorText(error, { spends }) {
  if (error?.name === 'TimeoutError') {
    return spends
      ? 'Obsignus did not answer in time. The time stamp may have been made and counted: read the balance with the quota operation before running the workflow again.'
      : 'Obsignus did not answer in time. Run the workflow again in a moment.';
  }
  if (!(error instanceof TypeError) || error.message !== 'fetch failed') return null;
  const code = error.cause?.code;
  if (typeof code === 'string' && NOT_SENT.has(code)) {
    return `Could not reach Obsignus (${code}). Check the network of the runner, and run the workflow again. Nothing was counted.`;
  }
  return spends
    ? 'The connection to Obsignus was lost. The time stamp may have been made and counted: read the balance with the quota operation before running the workflow again.'
    : 'The connection to Obsignus was lost. Run the workflow again in a moment.';
}
