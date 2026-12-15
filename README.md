# ResilientQueue (Node.js)

A JavaScript/Node.js port of the original Python [ResilientQueue](../resilient-queue)
project: a fault-tolerant task-processing system with a circuit breaker,
retry-with-backoff, an idempotency-keyed LRU cache, and a dead-letter queue.

This isn't a line-for-line translation. Node has no OS threads for
general-purpose concurrency and no blocking queue primitive, so several
pieces are genuinely redesigned around Node's single-threaded, event-loop
model rather than just re-typed. Every place that changed is called out
below and in the code comments.

## Tech stack

| Layer            | Choice                                | Why                                                                             |
| ---------------- | ------------------------------------- | ------------------------------------------------------------------------------- |
| Runtime          | Node.js 22                            | Native `fetch` and `AbortController` — no HTTP client dependency needed         |
| Web framework    | Express 5                             | The most widely recognized Node REST framework — easy for anyone to read        |
| Validation       | Zod                                   | The closest JS equivalent to Pydantic: schema-driven, type-inferring validation |
| Redis client     | `redis` (official, v6, promise-based) | Backs the optional distributed queue                                            |
| Testing          | Jest + Supertest                      | Standard pairing for unit + HTTP-level integration tests in Node                |
| Lint / format    | ESLint (flat config) + Prettier       | Equivalent role to `ruff` in the Python version                                 |
| Containerization | Docker + Docker Compose               | Same as the Python version                                                      |

## What changed in the port, and why

**No OS threads → concurrent async loops.** Python's `Worker(threading.Thread)`
runs on a real OS thread; the GIL still lets I/O-bound threads interleave
usefully. Node has no equivalent for general-purpose work — `worker_threads`
exists but is meant for CPU-bound tasks, not I/O. Since this workload
_is_ I/O-bound (waiting on a downstream HTTP call), the idiomatic Node
answer is simpler than a thread pool: each `Worker.start()` is an `async`
function that loops forever, and starting 3 of them _without_ awaiting each
one lets the event loop interleave them at every `await` — same practical
effect as 3 threads, achieved with zero threads.

**No locks needed.** The Python `LRUCache`, `TaskQueue`, and `CircuitBreaker`
all guard their state with `threading.Lock` because an OS thread can be
preempted mid-method. JavaScript's single-threaded execution model makes
that impossible for synchronous code — a method call always runs to
completion before any other JS code gets a turn. The Node versions of
those same classes have **zero locks**, not because the problem was
ignored, but because it doesn't exist here. This is worth being able to
explain out loud: it's a language-level guarantee, not a coincidence.

**No blocking queue → a custom `AsyncQueue`.** Python's `queue.Queue.get(timeout=)`
blocks the calling thread. Nothing should ever block Node's single event
loop, so `src/queue.js` implements a small promise-based FIFO
(`AsyncQueue`) where `pop(timeoutMs)` returns a Promise that resolves to
`null` if nothing arrives in time — same observable behavior, entirely
different mechanism (a list of pending resolver callbacks instead of an
OS-level blocking primitive).

**Decorator → higher-order function.** Python's `@retry_with_backoff(...)`
decorator syntax has no equally idiomatic JS equivalent for plain
functions, so `retryWithBackoff(fn, options)` in `src/retry.js` wraps a
function and returns a new one — same composition, function-call syntax
instead of `@` syntax.

**Pydantic → Zod.** `TaskCreateRequest` becomes a `z.object({...})` schema;
`req.body` is validated with `schema.safeParse()` instead of FastAPI's
automatic request-model binding, and a failed validation returns HTTP 422
with the issue list, matching FastAPI's status code for the same failure.

**Naming convention.** Fields are camelCase throughout
(`idempotencyKey`, not `idempotency_key`) to match JS convention rather
than mirroring Python's snake_case.

## Running it

```bash
npm install
npm start
```

```bash
curl -X POST http://127.0.0.1:8000/tasks \
  -H "Content-Type: application/json" \
  -d '{"payload": {"orderId": 123}, "idempotencyKey": "order-123"}'

curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/metrics
curl http://127.0.0.1:8000/dlq
```

### Testing against a real downstream dependency

By default, workers simulate a flaky dependency with a 30% random failure
rate. To test against something real instead:

```bash
# Terminal 1
node scripts/mockDownstream.js

# Terminal 2
DOWNSTREAM_URL=http://127.0.0.1:9001/process npm start
```

Then, while both are running:

```bash
curl -X POST http://127.0.0.1:9001/toggle    # flip the mock to failing
# submit a few tasks, then:
curl http://127.0.0.1:8000/metrics           # watch circuitState flip to OPEN
curl http://127.0.0.1:8000/dlq               # tasks that exhausted retries
curl -X POST http://127.0.0.1:9001/toggle    # flip back to healthy
# wait ~10s (the breaker's resetTimeoutMs), submit again — it recovers to CLOSED
```

### With Docker

```bash
docker build -t resilient-queue-js .
docker run -p 8000:8000 resilient-queue-js
```

### With Docker Compose (app + Redis)

```bash
docker compose up --build
```

### Load test

```bash
node scripts/loadTest.js --requests 200 --concurrency 20
```

## Results

All figures below are from actual runs of this code, not estimates.

**Test suite:** 33 tests passing (unit tests for the cache, circuit
breaker, retry wrapper, and async queue; mocked-`fetch` tests for the
real-downstream code path; Supertest-driven API integration tests;
Redis integration tests that skip cleanly when no Redis is reachable).
Lint and Prettier formatting both pass clean.

**Circuit breaker / DLQ, verified against a real HTTP dependency:**
toggling `scripts/mockDownstream.js` to a failing state and submitting 6
tasks produced `circuitState: "OPEN"` and all 6 tasks in `DEAD_LETTERED`
status; toggling it back healthy and waiting out the reset timeout
produced a fresh task succeeding and `circuitState` returning to
`"CLOSED"` — the identical failure/recovery cycle observed in the
Python version.

**Load test (write path, `POST /tasks`):** 200 requests at concurrency 20
completed in 0.46s — **~434 req/s**, p50 latency 32ms, p95 82ms. For
comparison, the equivalent Python/FastAPI/threading version measured
~195 req/s under the same shape of test. Take this as a directional
data point, not a rigorous benchmark — the two runs weren't on identical
hardware conditions or with byte-identical mock dependencies — but it's
consistent with the general expectation that Node's non-blocking I/O
model handles many concurrent short-lived HTTP calls with less overhead
than a thread-per-task-poll model, which is exactly the kind of
workload this project is.

## Tests

```bash
npm test        # 33 tests
npm run lint    # ESLint, zero warnings
npx prettier --check .
```

## Project structure

```
src/
  cache.js          LRU cache (hash map + doubly linked list)
  circuitBreaker.js Circuit breaker state machine
  retry.js          Retry-with-backoff higher-order function
  models.js         Task model + status enum
  queue.js          AsyncQueue, TaskQueue, DeadLetterQueue
  worker.js         Async worker loop (real or simulated downstream)
  redisQueue.js     Optional Redis-backed queue for cross-process scaling
  app.js            Express app factory (routes, validation)
  server.js         Entry point: wires dependencies, starts workers + server
scripts/
  mockDownstream.js Toggleable fake dependency for real-failure testing
  loadTest.js       Concurrent load test using native fetch
tests/              Jest + Supertest test suite
```

## Honest limitations (same spirit as the Python version)

- In-memory queue and cache mean state is lost on restart — the
  `RedisTaskQueue` module is the documented next step, same as the Python
  project, and for the same reason: it's the seam where "concurrent in one
  process" becomes "distributed across processes/containers."
- No visibility timeout — a process crash mid-task loses that task. A real
  fix mirrors SQS's approach: mark a task invisible for N seconds after
  it's polled, and only requeue it if it isn't acknowledged in that window.
- A single global circuit breaker guards all downstream calls; a more
  precise design would have one breaker per downstream target.
