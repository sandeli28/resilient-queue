const express = require('express');
const { z } = require('zod');
const { Task } = require('./models');

const taskCreateSchema = z.object({
  payload: z.record(z.string(), z.any()),
  idempotencyKey: z.string().min(1).optional(),
});

function toResponse(task) {
  return {
    id: task.id,
    status: task.status,
    attempts: task.attempts,
    error: task.error,
    result: task.result,
  };
}

/**
 * Builds the Express app without starting a listener -- keeps this
 * testable with supertest (which binds its own ephemeral port) and
 * keeps server startup/shutdown concerns in server.js.
 */
function createApp({ taskQueue, cache, breaker, workers }) {
  const app = express();
  app.use(express.json());

  app.post('/tasks', (req, res) => {
    const parsed = taskCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({ detail: parsed.error.issues });
    }

    const task = new Task({
      payload: parsed.data.payload,
      idempotencyKey: parsed.data.idempotencyKey ?? null,
    });
    taskQueue.submit(task);
    return res.status(201).json(toResponse(task));
  });

  app.get('/tasks/:id', (req, res) => {
    const task = taskQueue.get(req.params.id);
    if (!task) return res.status(404).json({ detail: 'task not found' });
    return res.json(toResponse(task));
  });

  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      workersAlive: workers.filter((w) => w.isAlive).length,
      circuitState: breaker.state,
    });
  });

  app.get('/metrics', (req, res) => {
    res.json({
      ...taskQueue.stats(),
      circuitState: breaker.state,
      cacheSize: cache.size,
      workers: workers.map((w) => ({
        id: w.id,
        processed: w.processedCount,
        alive: w.isAlive,
      })),
    });
  });

  app.get('/dlq', (req, res) => {
    res.json(taskQueue.dlq.list().map(toResponse));
  });

  // Centralized error handler -- catches malformed JSON bodies etc.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ detail: 'invalid JSON body' });
    }
    return res.status(500).json({ detail: 'internal server error' });
  });

  return app;
}

module.exports = { createApp, toResponse };
