const { Worker, DownstreamError } = require('../src/worker');
const { TaskQueue } = require('../src/queue');
const { LRUCache } = require('../src/cache');
const { CircuitBreaker } = require('../src/circuitBreaker');
const { Task } = require('../src/models');

function makeWorker(overrides = {}) {
  return new Worker({
    id: 'test',
    taskQueue: new TaskQueue(),
    cache: new LRUCache(8),
    breaker: new CircuitBreaker(),
    downstreamUrl: 'http://fake-downstream/process',
    ...overrides,
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

test('real downstream success returns response body', async () => {
  const worker = makeWorker();
  const task = new Task({ payload: { orderId: 1 } });

  const mockResponse = {
    status: 200,
    json: jest.fn().mockResolvedValue({ ok: true }),
  };
  jest.spyOn(global, 'fetch').mockResolvedValue(mockResponse);

  const result = await worker._callRealDownstream(task);

  expect(global.fetch).toHaveBeenCalledWith(
    'http://fake-downstream/process',
    expect.objectContaining({ method: 'POST' })
  );
  expect(result.downstreamStatus).toBe(200);
  expect(result.downstreamBody).toEqual({ ok: true });
});

test('real downstream 5xx raises DownstreamError', async () => {
  const worker = makeWorker();
  const task = new Task({ payload: {} });
  jest.spyOn(global, 'fetch').mockResolvedValue({ status: 500, json: jest.fn() });

  await expect(worker._callRealDownstream(task)).rejects.toThrow(DownstreamError);
});

test('real downstream network error raises DownstreamError', async () => {
  const worker = makeWorker();
  const task = new Task({ payload: {} });
  jest.spyOn(global, 'fetch').mockRejectedValue(new Error('connection refused'));

  await expect(worker._callRealDownstream(task)).rejects.toThrow(DownstreamError);
});

test('no downstreamUrl falls back to simulation', async () => {
  const worker = makeWorker({ downstreamUrl: null, failureRate: 0 });
  const task = new Task({ payload: {} });
  const fetchSpy = jest.spyOn(global, 'fetch');

  const result = await worker._callDownstream(task);

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(result.processedBy).toBe('test');
});

test('idempotency key serves cached result without calling downstream again', async () => {
  const cache = new LRUCache(8);
  const worker = makeWorker({ downstreamUrl: null, failureRate: 0, cache });
  const task1 = new Task({ payload: { a: 1 }, idempotencyKey: 'order-1' });
  const task2 = new Task({ payload: { a: 1 }, idempotencyKey: 'order-1' });

  const spy = jest.spyOn(worker, '_callSimulatedDownstream');

  await worker._process(task1);
  await worker._process(task2);

  expect(spy).toHaveBeenCalledTimes(1);
});
