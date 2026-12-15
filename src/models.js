const { randomUUID } = require('node:crypto');

const TaskStatus = Object.freeze({
  QUEUED: 'QUEUED',
  PROCESSING: 'PROCESSING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  DEAD_LETTERED: 'DEAD_LETTERED',
});

class Task {
  constructor({ payload, idempotencyKey = null }) {
    this.id = randomUUID();
    this.payload = payload;
    this.idempotencyKey = idempotencyKey;
    this.status = TaskStatus.QUEUED;
    this.attempts = 0;
    this.createdAt = new Date().toISOString();
    this.updatedAt = this.createdAt;
    this.error = null;
    this.result = null;
  }

  touch() {
    this.updatedAt = new Date().toISOString();
  }
}

module.exports = { Task, TaskStatus };
