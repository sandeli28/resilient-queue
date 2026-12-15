const { TaskStatus } = require('./models');

/**
 * A promise-based FIFO queue with a `pop(timeoutMs)` that resolves to
 * `null` on timeout instead of blocking forever -- the Node
 * equivalent of Python's `queue.Queue.get(timeout=...)`. Node has no
 * built-in blocking queue (nothing should block the single event
 * loop), so this is built from an array buffer plus a list of
 * pending "waiting consumer" resolvers.
 */
class AsyncQueue {
  constructor() {
    this._items = [];
    this._waiting = [];
  }

  push(item) {
    const resolve = this._waiting.shift();
    if (resolve) {
      resolve(item);
    } else {
      this._items.push(item);
    }
  }

  pop(timeoutMs) {
    if (this._items.length > 0) {
      return Promise.resolve(this._items.shift());
    }

    return new Promise((resolve) => {
      let settled = false;

      const onItem = (item) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(item);
      };

      this._waiting.push(onItem);

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const idx = this._waiting.indexOf(onItem);
        if (idx !== -1) this._waiting.splice(idx, 1);
        resolve(null);
      }, timeoutMs);
    });
  }

  get size() {
    return this._items.length;
  }
}

class DeadLetterQueue {
  constructor() {
    this._items = [];
  }

  add(task) {
    this._items.push(task);
  }

  list() {
    return [...this._items];
  }
}

/**
 * Task lifecycle manager, modeled loosely on SQS semantics: a task
 * pulled by a worker moves to PROCESSING, and on failure is either
 * requeued for another attempt or, after maxAttempts, moved to the
 * dead-letter queue.
 */
class TaskQueue {
  constructor({ maxAttempts = 3 } = {}) {
    this.maxAttempts = maxAttempts;
    this._queue = new AsyncQueue();
    this._tasks = new Map();
    this.dlq = new DeadLetterQueue();
  }

  submit(task) {
    this._tasks.set(task.id, task);
    this._queue.push(task.id);
    return task;
  }

  get(taskId) {
    return this._tasks.get(taskId) ?? null;
  }

  async poll(timeoutMs = 1000) {
    const taskId = await this._queue.pop(timeoutMs);
    if (taskId === null) return null;

    const task = this._tasks.get(taskId);
    if (!task) return null;

    task.status = TaskStatus.PROCESSING;
    task.attempts += 1;
    task.touch();
    return task;
  }

  ack(task, result) {
    task.status = TaskStatus.SUCCEEDED;
    task.result = result;
    task.touch();
  }

  fail(task, errorMessage) {
    task.error = errorMessage;
    if (task.attempts >= this.maxAttempts) {
      task.status = TaskStatus.DEAD_LETTERED;
      task.touch();
      this.dlq.add(task);
    } else {
      task.status = TaskStatus.QUEUED;
      task.touch();
      this._queue.push(task.id);
    }
  }

  stats() {
    const byStatus = {};
    for (const task of this._tasks.values()) {
      byStatus[task.status] = (byStatus[task.status] ?? 0) + 1;
    }
    return {
      pendingInQueue: this._queue.size,
      totalTasks: this._tasks.size,
      byStatus,
      deadLettered: this.dlq.list().length,
    };
  }
}

module.exports = { TaskQueue, DeadLetterQueue, AsyncQueue };
