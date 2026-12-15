const { createClient } = require('redis');
const { Task, TaskStatus } = require('./models');

const QUEUE_KEY = 'resilientqueue:pending';
const TASK_PREFIX = 'resilientqueue:task:';
const DLQ_KEY = 'resilientqueue:dlq';

/**
 * Redis-backed queue with the same interface as TaskQueue. The
 * in-process TaskQueue works great inside one Node process, but
 * multiple API/worker processes -- or containers -- can't share a
 * JS object across process boundaries. This swaps the backing store
 * to Redis (BLPOP-based queue + a JSON blob per task) so any number
 * of worker processes can pull from the SAME queue -- the step that
 * turns "concurrent" into genuinely distributed.
 *
 * Not wired into src/server.js by default, so the core project has
 * zero external dependencies to run and test.
 */
class RedisTaskQueue {
  constructor({ redisUrl = 'redis://localhost:6379', maxAttempts = 3 } = {}) {
    this.client = createClient({ url: redisUrl });
    this.maxAttempts = maxAttempts;
  }

  async connect() {
    if (!this.client.isOpen) {
      await this.client.connect();
    }
  }

  async disconnect() {
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }

  _key(taskId) {
    return `${TASK_PREFIX}${taskId}`;
  }

  _serialize(task) {
    return JSON.stringify(task);
  }

  _deserialize(raw) {
    const data = JSON.parse(raw);
    const task = new Task({ payload: data.payload, idempotencyKey: data.idempotencyKey });
    task.id = data.id;
    task.status = data.status;
    task.attempts = data.attempts;
    task.error = data.error;
    task.result = data.result;
    return task;
  }

  async submit({ payload, idempotencyKey = null } = {}) {
    const task = new Task({ payload, idempotencyKey });
    await this.client.set(this._key(task.id), this._serialize(task));
    await this.client.rPush(QUEUE_KEY, task.id);
    return task;
  }

  async get(taskId) {
    const raw = await this.client.get(this._key(taskId));
    return raw ? this._deserialize(raw) : null;
  }

  async poll(timeoutSec = 1) {
    const result = await this.client.blPop(QUEUE_KEY, timeoutSec);
    if (!result) return null;

    const task = await this.get(result.element);
    if (!task) return null;

    task.status = TaskStatus.PROCESSING;
    task.attempts += 1;
    await this.client.set(this._key(task.id), this._serialize(task));
    return task;
  }

  async ack(task, result) {
    task.status = TaskStatus.SUCCEEDED;
    task.result = result;
    await this.client.set(this._key(task.id), this._serialize(task));
  }

  async fail(task, errorMessage) {
    task.error = errorMessage;
    if (task.attempts >= this.maxAttempts) {
      task.status = TaskStatus.DEAD_LETTERED;
      await this.client.set(this._key(task.id), this._serialize(task));
      await this.client.rPush(DLQ_KEY, task.id);
    } else {
      task.status = TaskStatus.QUEUED;
      await this.client.set(this._key(task.id), this._serialize(task));
      await this.client.rPush(QUEUE_KEY, task.id);
    }
  }
}

module.exports = { RedisTaskQueue };
