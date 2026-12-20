// The quota operation: the balance of the API key, read from GET /quota, which is free.

const number = (value) => (Number.isFinite(value) ? value : 0);

/**
 * The time stamps the key may still make: for a test key, those of today; for a live key,
 * the time stamps bought, the free ones still valid and those included in the current
 * period of a tailored offer.
 */
export function remainingOf(quota) {
  if (quota.mode === 'test') {
    const test = quota.test ?? {};
    return Number.isFinite(test.remaining_today) ? test.remaining_today : Math.max(number(test.daily_limit) - number(test.used_today), 0);
  }
  const trial = quota.trial && !quota.trial.expired ? number(quota.trial.remaining) : 0;
  const period = quota.period ? number(quota.remaining) : 0;
  return number(quota.credits?.remaining) + trial + period;
}

function sentenceOf(quota, remaining) {
  if (quota.mode === 'test') {
    const reset = quota.test?.resets_at;
    return `This test key may make ${remaining} more test time stamps today${reset ? `, until ${reset}` : ''}.`;
  }
  const expiry = quota.credits?.remaining ? quota.credits.expires_at : null;
  return `This key may make ${remaining} more time stamps${expiry ? `; those bought are valid until ${expiry}` : ''}.`;
}

/** Runs the quota operation. */
export async function readQuota({ runtime, api }) {
  const quota = await api.quota();
  const remaining = remainingOf(quota);
  const sentence = sentenceOf(quota, remaining);
  runtime.info(sentence);
  runtime.setOutput('remaining', String(remaining));
  runtime.setOutput('results', JSON.stringify(quota));
  runtime.summary(['### Obsignus balance', '', sentence, ''].join('\n'));
}
