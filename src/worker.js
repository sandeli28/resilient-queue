const { retryWithBackoff } = require('./retry');

/**
 * A "worker" here is a single async function that loops forever,
 * awaiting the queue and awaiting downstream calls. Running 3 of
 * these concurrently (via start() called 3 times without awaiting
 * each one) achieves the same effect as Python's 3 OS threads for
 * I/O-bound work like this, because Node's event loop switches
 * between them at every `await` point -- no real parallelism is
 * needed or possible here since the "work" is waiting on network
 * calls, not burning CPU.
 */

class DownstreamError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DownstreamError';
  }
}

class Worker {
  constructor({
    id,
    taskQueue,
    cache,
    breaker,
    failureRate = 0.3,
    pollTimeoutMs = 1000,
    downstreamUrl = null,
    downstreamTimeoutMs = 3000,
  }) {
    this.id = id;
    this.queue = taskQueue;
    this.cache = cache;
    this.breaker = breaker;
    this.failureRate = failureRate;
    this.pollTimeoutMs = pollTimeoutMs;
    // If set, the worker makes a real HTTP call instead of simulating
    // random failures -- point it at scripts/mockDownstream.js to test
    // retries/circuit-breaker against actual network behavior.
    this.downstreamUrl = downstreamUrl;
    this.downstreamTimeoutMs = downstreamTimeoutMs;
    this.processedCount = 0;
    this._stopped = false;

    this._retryingCallDownstream = retryWithBackoff(this._callDownstream.bind(this), {
      maxAttempts: 3,
      baseDelayMs: 100,
      retryOn: (err) => err instanceof DownstreamError,
    });
  }

  stop() {
    this._stopped = true;
  }

  get isAlive() {
    return !this._stopped;
  }

  async _callDownstream(task) {
    if (this.downstreamUrl) {
      return this._callRealDownstream(task);
    }
    return this._callSimulatedDownstream(task);
  }

  async _callRealDownstream(task) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.downstreamTimeoutMs);

    let response;
    try {
      response = await fetch(this.downstreamUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(task.payload),
        signal: controller.signal,
      });
    } catch (err) {
      // Covers connection refused, DNS failure, and aborts on timeout --
      // the real-world failure modes a random-failure simulation can't.
      throw new DownstreamError(`downstream network error: ${err.message}`);
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 500) {
      throw new DownstreamError(`downstream returned ${response.status}`);
    }

    const body = await response.json().catch(() => null);
    return { processedBy: this.id, downstreamStatus: response.status, downstreamBody: body };
  }

  async _callSimulatedDownstream(task) {
    // Fallback used when no downstreamUrl is configured -- keeps the
    // project runnable with zero external services.
    if (Math.random() < this.failureRate) {
      throw new DownstreamError(`simulated downstream blip processing task ${task.id}`);
    }
    return { processedBy: this.id, payloadEcho: task.payload };
  }

  async _process(task) {
    if (task.idempotencyKey) {
      const cached = this.cache.get(task.idempotencyKey);
      if (cached !== undefined) return cached;
    }

    const result = await this.breaker.call(this._retryingCallDownstream, task);

    if (task.idempotencyKey) {
      this.cache.put(task.idempotencyKey, result);
    }
    return result;
  }

  /**
   * Starts the worker's loop. Deliberately NOT awaited by the caller --
   * this Promise runs for the process lifetime, the async equivalent of
   * Thread.start() in the Python version.
   */
  async start() {
    while (!this._stopped) {
      const task = await this.queue.poll(this.pollTimeoutMs);
      if (!task) continue;

      try {
        const result = await this._process(task);
        this.queue.ack(task, result);
        this.processedCount += 1;
      } catch (err) {
        // A worker loop must never throw out of start() -- one bad task
        // shouldn't kill the whole worker.
        this.queue.fail(task, err.message);
      }
    }
  }
}

module.exports = { Worker, DownstreamError };
