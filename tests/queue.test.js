const { AsyncQueue, TaskQueue } = require('../src/queue');
const { Task, TaskStatus } = require('../src/models');

describe('AsyncQueue', () => {
  test('pop resolves immediately if an item is already buffered', async () => {
    const q = new AsyncQueue();
    q.push('a');
    await expect(q.pop(1000)).resolves.toBe('a');
  });

  test('pop resolves once an item is pushed later', async () => {
    const q = new AsyncQueue();
    const popped = q.pop(1000);
    q.push('a');
    await expect(popped).resolves.toBe('a');
  });

  test('pop resolves to null on timeout with no items', async () => {
    const q = new AsyncQueue();
    await expect(q.pop(50)).resolves.toBeNull();
  });
});

describe('TaskQueue', () => {
  test('submit then poll moves task to PROCESSING and increments attempts', async () => {
    const queue = new TaskQueue({ maxAttempts: 3 });
    const task = new Task({ payload: { x: 1 } });
    queue.submit(task);

    const polled = await queue.poll(1000);
    expect(polled.id).toBe(task.id);
    expect(polled.status).toBe(TaskStatus.PROCESSING);
    expect(polled.attempts).toBe(1);
  });

  test('ack marks task SUCCEEDED with a result', async () => {
    const queue = new TaskQueue();
    const task = new Task({ payload: {} });
    queue.submit(task);
    const polled = await queue.poll(1000);
    queue.ack(polled, { ok: true });
    expect(queue.get(task.id).status).toBe(TaskStatus.SUCCEEDED);
    expect(queue.get(task.id).result).toEqual({ ok: true });
  });

  test('fail requeues until maxAttempts, then dead-letters', async () => {
    const queue = new TaskQueue({ maxAttempts: 2 });
    const task = new Task({ payload: {} });
    queue.submit(task);

    let polled = await queue.poll(1000);
    queue.fail(polled, 'boom');
    expect(queue.get(task.id).status).toBe(TaskStatus.QUEUED);

    polled = await queue.poll(1000);
    expect(polled.attempts).toBe(2);
    queue.fail(polled, 'boom again');

    expect(queue.get(task.id).status).toBe(TaskStatus.DEAD_LETTERED);
    expect(queue.dlq.list()).toHaveLength(1);
  });

  test('stats reflects counts by status', async () => {
    const queue = new TaskQueue();
    queue.submit(new Task({ payload: {} }));
    const stats = queue.stats();
    expect(stats.totalTasks).toBe(1);
    expect(stats.byStatus.QUEUED).toBe(1);
  });
});
