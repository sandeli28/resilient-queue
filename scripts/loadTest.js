/**
 * Lightweight concurrent load test -- native fetch only, no extra
 * dependencies. Fires N tasks at the running API with a pool of
 * concurrent "clients" and reports latency + final queue metrics.
 *
 * Usage:
 *   node scripts/loadTest.js --requests 200 --concurrency 20
 */

function parseArgs() {
  const args = { baseUrl: 'http://127.0.0.1:8000', requests: 200, concurrency: 20 };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    const value = argv[i + 1];
    if (key === 'base-url') args.baseUrl = value;
    if (key === 'requests') args.requests = Number(value);
    if (key === 'concurrency') args.concurrency = Number(value);
  }
  return args;
}

async function submitOne(baseUrl, i) {
  const start = performance.now();
  await fetch(`${baseUrl}/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: { n: i } }),
  });
  return performance.now() - start;
}

// Simple concurrency-limited pool -- runs `concurrency` requests in
// flight at a time, similar in effect to Python's ThreadPoolExecutor.
async function runPool(total, concurrency, worker) {
  const results = [];
  let next = 0;

  async function runner() {
    while (next < total) {
      const i = next;
      next += 1;
      results.push(await worker(i));
    }
  }

  await Promise.all(Array.from({ length: concurrency }, runner));
  return results;
}

async function main() {
  const { baseUrl, requests, concurrency } = parseArgs();

  const started = performance.now();
  const latencies = await runPool(requests, concurrency, (i) => submitOne(baseUrl, i));
  const totalTimeMs = performance.now() - started;

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)];
  const p95 = latencies[Math.floor(latencies.length * 0.95)];

  console.log(`Submitted ${requests} requests with concurrency ${concurrency}`);
  console.log(
    `Total wall time: ${(totalTimeMs / 1000).toFixed(2)}s  (${(requests / (totalTimeMs / 1000)).toFixed(1)} req/s)`
  );
  console.log(`Latency p50: ${p50.toFixed(1)}ms  p95: ${p95.toFixed(1)}ms`);

  await new Promise((resolve) => setTimeout(resolve, 2000)); // let workers drain
  const metrics = await fetch(`${baseUrl}/metrics`).then((r) => r.json());
  console.log('\nFinal metrics:', metrics);
}

main();
