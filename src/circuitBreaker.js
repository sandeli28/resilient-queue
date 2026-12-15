/**
 * Classic circuit breaker: CLOSED -> OPEN -> HALF_OPEN -> CLOSED.
 * Stops calling a failing dependency once failures cross a threshold,
 * waits `resetTimeoutMs`, then allows one probe call through before
 * fully closing again.
 */

const CircuitState = Object.freeze({
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN',
});

class CircuitOpenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CircuitOpenError';
  }
}

class CircuitBreaker {
  constructor({ failureThreshold = 5, resetTimeoutMs = 30_000 } = {}) {
    this.failureThreshold = failureThreshold;
    this.resetTimeoutMs = resetTimeoutMs;
    this._state = CircuitState.CLOSED;
    this._failures = 0;
    this._openedAt = null;
  }

  get state() {
    if (
      this._state === CircuitState.OPEN &&
      this._openedAt !== null &&
      Date.now() - this._openedAt >= this.resetTimeoutMs
    ) {
      this._state = CircuitState.HALF_OPEN;
    }
    return this._state;
  }

  async call(fn, ...args) {
    if (this.state === CircuitState.OPEN) {
      throw new CircuitOpenError('circuit is open; call rejected');
    }

    try {
      const result = await fn(...args);
      this._recordSuccess();
      return result;
    } catch (err) {
      this._recordFailure();
      throw err;
    }
  }

  _recordFailure() {
    this._failures += 1;
    if (this._failures >= this.failureThreshold) {
      this._state = CircuitState.OPEN;
      this._openedAt = Date.now();
    }
  }

  _recordSuccess() {
    this._failures = 0;
    this._state = CircuitState.CLOSED;
    this._openedAt = null;
  }
}

module.exports = { CircuitBreaker, CircuitOpenError, CircuitState };
