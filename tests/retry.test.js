const { retryWithBackoff } = require('../src/retry');

test('succeeds after transient failures', async () => {
  let calls = 0;
  const flaky = retryWithBackoff(
    async () => {
      calls += 1;
      if (calls < 3) throw new Error('transient');
      return 'ok';
    },
    { maxAttempts: 3, baseDelayMs: 5, jitterMs: 0 }
  );

  await expect(flaky()).resolves.toBe('ok');
  expect(calls).toBe(3);
});

test('throws after max attempts', async () => {
  let calls = 0;
  const alwaysFails = retryWithBackoff(
    async () => {
      calls += 1;
      throw new Error('permanent');
    },
    { maxAttempts: 2, baseDelayMs: 5, jitterMs: 0 }
  );

  await expect(alwaysFails()).rejects.toThrow('permanent');
  expect(calls).toBe(2);
});

test('only retries errors matched by retryOn', async () => {
  class SpecificError extends Error {}

  const raisesOther = retryWithBackoff(
    async () => {
      throw new TypeError('not retried');
    },
    { maxAttempts: 3, baseDelayMs: 5, retryOn: (err) => err instanceof SpecificError }
  );

  await expect(raisesOther()).rejects.toThrow(TypeError);
});
