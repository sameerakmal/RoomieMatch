import assert from 'node:assert/strict';
import { test } from 'node:test';
import axios from 'axios';
import { isTransientSessionError, withTransientRetry } from '../../client/src/utils/sessionRetry.js';

function makeAxiosError(status?: number, code = 'ERR_BAD_RESPONSE') {
  return new axios.AxiosError(
    'request failed',
    code,
    undefined,
    undefined,
    status === undefined ? undefined : ({ status } as never),
  );
}

test('isTransientSessionError classifies network/timeout and 408/502/503/504 as transient', () => {
  assert.equal(isTransientSessionError(makeAxiosError(undefined, 'ECONNABORTED')), true);
  assert.equal(isTransientSessionError(makeAxiosError(undefined, 'ERR_NETWORK')), true);
  assert.equal(isTransientSessionError(makeAxiosError(408)), true);
  assert.equal(isTransientSessionError(makeAxiosError(502)), true);
  assert.equal(isTransientSessionError(makeAxiosError(503)), true);
  assert.equal(isTransientSessionError(makeAxiosError(504)), true);

  assert.equal(isTransientSessionError(makeAxiosError(401)), false);
  assert.equal(isTransientSessionError(makeAxiosError(400)), false);
  assert.equal(isTransientSessionError(new axios.CanceledError('aborted')), false);
  assert.equal(isTransientSessionError(new Error('non-axios')), false);
});

test('withTransientRetry retries transient errors and succeeds once backend wakes up', async () => {
  let attempts = 0;
  const user = await withTransientRetry(
    async () => {
      attempts++;
      if (attempts < 3) throw makeAxiosError(attempts === 1 ? undefined : 502, 'ECONNABORTED');
      return { id: 'u1' };
    },
    { maxAttempts: 3, retryDelayMs: 1 },
  );
  assert.equal(attempts, 3);
  assert.deepEqual(user, { id: 'u1' });
});

test('withTransientRetry does not retry 401 or non-transient responses', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      withTransientRetry(
        async () => {
          attempts++;
          throw makeAxiosError(401);
        },
        { maxAttempts: 3, retryDelayMs: 1 },
      ),
    (err: unknown) => axios.isAxiosError(err) && err.response?.status === 401,
  );
  assert.equal(attempts, 1);
});

test('withTransientRetry stops immediately when aborted via AbortSignal', async () => {
  const controller = new AbortController();
  let attempts = 0;
  const promise = withTransientRetry(
    async () => {
      attempts++;
      throw makeAxiosError(undefined, 'ECONNABORTED');
    },
    { signal: controller.signal, maxAttempts: 3, retryDelayMs: 5000 },
  );
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(() => promise, { name: 'AbortError' });
  assert.equal(attempts, 1);
});
