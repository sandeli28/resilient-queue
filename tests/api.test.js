const request = require('supertest');
const { createApp } = require('../src/app');
const { TaskQueue } = require('../src/queue');
const { LRUCache } = require('../src/cache');
const { CircuitBreaker } = require('../src/circuitBreaker');
const { Worker } = require('../src/worker');

function buildTestApp({ failureRate = 0.3 } = {}) {
  const taskQueue = new TaskQueue({ maxAttempts: 3 });
  const cache = new LRUCache(256);
  const breaker = new CircuitBreaker({ failureThreshold: 5, resetTimeoutMs: 10_000 });
  const workers = [0, 1, 2].map(
    (i) =>
      new Worker({
        id: String(i),
        taskQueue,
        cache,
        breaker,
        failureRate,
        pollTimeoutMs: 100,
      })
  );
  workers.forEach((w) => {
    w.start();
  });
  const app = createApp({ taskQueue, cache, breaker, workers });
  return { app, workers, taskQueue };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('ResilientQueue API', () => {
  let app;
  let workers;

  beforeEach(() => {
    ({ app, workers } = buildTestApp({ failureRate: 0 })); // deterministic success for most tests
  });

  afterEach(() => {
    workers.forEach((w) => w.stop());
  });

  test('POST /tasks validates the body', async () => {
    const res = await request(app).post('/tasks').send({});
    expect(res.status).toBe(422);
  });

  test('submit and track a task through to SUCCEEDED', async () => {
    const submit = await request(app)
      .post('/tasks')
      .send({ payload: { x: 1 } });
    expect(submit.status).toBe(201);
    expect(['QUEUED', 'PROCESSING']).toContain(submit.body.status);

    const taskId = submit.body.id;
    let finalStatus;
    for (let i = 0; i < 50; i += 1) {
      const got = await request(app).get(`/tasks/${taskId}`);
      finalStatus = got.body.status;
      if (finalStatus === 'SUCCEEDED' || finalStatus === 'DEAD_LETTERED') break;
      await sleep(100);
    }
    expect(finalStatus).toBe('SUCCEEDED');
  });

  test('GET /tasks/:id returns 404 for unknown id', async () => {
    const res = await request(app).get('/tasks/does-not-exist');
    expect(res.status).toBe(404);
  });

  test('GET /health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.workersAlive).toBe(3);
  });

  test('GET /metrics shape', async () => {
    await request(app)
      .post('/tasks')
      .send({ payload: { x: 1 } });
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('byStatus');
    expect(res.body).toHaveProperty('circuitState');
    expect(res.body).toHaveProperty('workers');
  });

  test('GET /dlq returns an array', async () => {
    const res = await request(app).get('/dlq');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});

describe('ResilientQueue API under guaranteed failure', () => {
  test('a task that always fails ends up dead-lettered', async () => {
    const { app, workers } = buildTestApp({ failureRate: 1 }); // always fails
    try {
      const submit = await request(app)
        .post('/tasks')
        .send({ payload: { x: 1 } });
      const taskId = submit.body.id;

      let finalStatus;
      for (let i = 0; i < 50; i += 1) {
        const got = await request(app).get(`/tasks/${taskId}`);
        finalStatus = got.body.status;
        if (finalStatus === 'DEAD_LETTERED') break;
        await sleep(100);
      }
      expect(finalStatus).toBe('DEAD_LETTERED');

      const dlq = await request(app).get('/dlq');
      expect(dlq.body.some((t) => t.id === taskId)).toBe(true);
    } finally {
      workers.forEach((w) => w.stop());
    }
  });
});
