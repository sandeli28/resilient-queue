/**
 * A tiny, controllable "real" downstream dependency -- for testing
 * ResilientQueue's circuit breaker and retry logic against genuine
 * network calls instead of a random-number simulation.
 *
 * Run it in a SECOND terminal:
 *   node scripts/mockDownstream.js
 *
 * Then point ResilientQueue at it (in the terminal where you start the
 * main server, before running it):
 *   DOWNSTREAM_URL=http://127.0.0.1:9001/process npm start        (macOS/Linux)
 *   set DOWNSTREAM_URL=http://127.0.0.1:9001/process && npm start (Windows cmd)
 *   $env:DOWNSTREAM_URL="http://127.0.0.1:9001/process"; npm start (PowerShell)
 *
 * While both are running, flip this service between healthy and failing:
 *   curl -X POST http://127.0.0.1:9001/toggle
 *
 * Check how many real calls it has received (proves the idempotency
 * cache is preventing duplicate calls, not just duplicate work):
 *   curl http://127.0.0.1:9001/stats
 */

const express = require('express');

const app = express();
app.use(express.json());

const state = { failing: false, callCount: 0 };

app.post('/toggle', (req, res) => {
  state.failing = !state.failing;
  res.json({ failing: state.failing });
});

app.get('/stats', (req, res) => {
  res.json(state);
});

app.post('/process', (req, res) => {
  state.callCount += 1;
  if (state.failing) {
    return res.status(500).json({ detail: 'simulated outage' });
  }
  return res.json({ received: req.body, status: 'ok' });
});

const PORT = Number(process.env.MOCK_PORT ?? 9001);
app.listen(PORT, () => {
  console.log(`Mock downstream listening on port ${PORT}`);
});
