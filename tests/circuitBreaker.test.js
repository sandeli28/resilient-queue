const { CircuitBreaker, CircuitOpenError, CircuitState } = require('../src/circuitBreaker');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function boom() {
  throw new Error('fail');
}

test('opens after failure threshold', async () => {
  const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 300 });

  await expect(cb.call(boom)).rejects.toThrow('fail');
  await expect(cb.call(boom)).rejects.toThrow('fail');

  expect(cb.state).toBe(CircuitState.OPEN);
  await expect(cb.call(boom)).rejects.toThrow(CircuitOpenError);
});

test('half-open then closes on a successful probe', async () => {
  const cb = new CircuitBreaker({ failureThreshold: 1, resetTimeoutMs: 100 });

  await expect(cb.call(boom)).rejects.toThrow('fail');
  expect(cb.state).toBe(CircuitState.OPEN);

  await sleep(150);
  expect(cb.state).toBe(CircuitState.HALF_OPEN);

  const result = await cb.call(async () => 'ok');
  expect(result).toBe('ok');
  expect(cb.state).toBe(CircuitState.CLOSED);
});

test('successful calls do not trip the breaker', async () => {
  const cb = new CircuitBreaker({ failureThreshold: 2, resetTimeoutMs: 1000 });
  for (let i = 0; i < 10; i += 1) {
    expect(await cb.call(async () => 'ok')).toBe('ok');
  }
  expect(cb.state).toBe(CircuitState.CLOSED);
});
