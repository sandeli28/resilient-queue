const { createClient } = require('redis');
const { RedisTaskQueue } = require('../src/redisQueue');

async function isRedisAvailable() {
  const client = createClient({ url: 'redis://localhost:6379' });
  try {
    await client.connect();
    await client.ping();
    await client.quit();
    return true;
  } catch {
    return false;
  }
}

let redisAvailable = false;

beforeAll(async () => {
  redisAvailable = await isRedisAvailable();
  if (!redisAvailable) {
    console.warn('Skipping Redis queue tests: no Redis reachable on localhost:6379');
  }
});

describe('RedisTaskQueue', () => {
  let queue;

  beforeEach(async () => {
    if (!redisAvailable) return;
    queue = new RedisTaskQueue({ maxAttempts: 2 });
    await queue.connect();
    await queue.client.flushDb();
  });

  afterEach(async () => {
    if (queue) await queue.disconnect();
  });

  test('submit and poll roundtrip', async () => {
    if (!redisAvailable) return;
    const task = await queue.submit({ payload: { hello: 'world' } });
    const polled = await queue.poll(1);

    expect(polled.id).toBe(task.id);
    expect(polled.payload).toEqual({ hello: 'world' });
    expect(polled.attempts).toBe(1);
  });

  test('fail requeues until maxAttempts then dead-letters', async () => {
    if (!redisAvailable) return;
    const task = await queue.submit({ payload: { x: 1 } });

    let polled = await queue.poll(1);
    await queue.fail(polled, 'boom');

    const requeued = await queue.poll(1);
    expect(requeued.id).toBe(task.id);
    expect(requeued.attempts).toBe(2);

    await queue.fail(requeued, 'boom again');
    const final = await queue.get(task.id);
    expect(final.status).toBe('DEAD_LETTERED');
  });

  test('ack marks succeeded', async () => {
    if (!redisAvailable) return;
    const task = await queue.submit({ payload: { x: 1 } });
    const polled = await queue.poll(1);
    await queue.ack(polled, { ok: true });

    const final = await queue.get(task.id);
    expect(final.status).toBe('SUCCEEDED');
    expect(final.result).toEqual({ ok: true });
  });
});
