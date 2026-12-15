const { createApp } = require('./app');
const { TaskQueue } = require('./queue');
const { LRUCache } = require('./cache');
const { CircuitBreaker } = require('./circuitBreaker');
const { Worker } = require('./worker');

const PORT = Number(process.env.PORT ?? 8000);
const NUM_WORKERS = Number(process.env.NUM_WORKERS ?? 3);
// Set DOWNSTREAM_URL to make workers call a real HTTP endpoint instead of
// simulating random failures -- e.g. http://127.0.0.1:9001/process when
// running scripts/mockDownstream.js. Unset keeps the zero-dependency
// simulated behavior.
const DOWNSTREAM_URL = process.env.DOWNSTREAM_URL || null;

const taskQueue = new TaskQueue({ maxAttempts: 3 });
const cache = new LRUCache(256);
const breaker = new CircuitBreaker({ failureThreshold: 5, resetTimeoutMs: 10_000 });

const workers = [];
for (let i = 0; i < NUM_WORKERS; i += 1) {
  const worker = new Worker({
    id: String(i),
    taskQueue,
    cache,
    breaker,
    downstreamUrl: DOWNSTREAM_URL,
  });
  workers.push(worker);
  // Deliberately not awaited: this kicks off the worker's loop
  // concurrently on the event loop, same role as Thread.start() in
  // the Python version. Any unexpected rejection is logged rather
  // than crashing the process.
  worker.start().catch((err) => {
    console.error(`worker ${worker.id} crashed:`, err);
  });
}

const app = createApp({ taskQueue, cache, breaker, workers });

const server = app.listen(PORT, () => {
  console.log(`ResilientQueue listening on port ${PORT}`);
  if (DOWNSTREAM_URL) {
    console.log(`Using real downstream: ${DOWNSTREAM_URL}`);
  } else {
    console.log('Using simulated downstream (set DOWNSTREAM_URL to use a real one)');
  }
});

function shutdown() {
  console.log('Shutting down...');
  workers.forEach((w) => w.stop());
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { app, server, taskQueue, cache, breaker, workers };
