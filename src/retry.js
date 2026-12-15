/**
 * Wraps an async function with exponential backoff + jitter.
 * JavaScript has no decorator syntax as stable as Python's, so the
 * idiomatic equivalent is a higher-order function that returns a new
 * wrapped function -- same effect, different mechanism.
 */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryWithBackoff(
  fn,
  {
    maxAttempts = 3,
    baseDelayMs = 200,
    maxDelayMs = 5000,
    jitterMs = 100,
    retryOn = () => true,
  } = {}
) {
  return async function wrapped(...args) {
    let attempt = 0;
    while (true) {
      attempt += 1;
      try {
        return await fn(...args);
      } catch (err) {
        if (!retryOn(err) || attempt >= maxAttempts) throw err;
        const delay =
          Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs) + Math.random() * jitterMs;
        await sleep(delay);
      }
    }
  };
}

module.exports = { retryWithBackoff, sleep };
