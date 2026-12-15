const { LRUCache } = require('../src/cache');

test('put/get roundtrip', () => {
  const cache = new LRUCache(2);
  cache.put('a', 1);
  expect(cache.get('a')).toBe(1);
});

test('eviction order', () => {
  const cache = new LRUCache(2);
  cache.put('a', 1);
  cache.put('b', 2);
  cache.get('a'); // 'a' is now most recently used
  cache.put('c', 3); // evicts 'b', the least recently used
  expect(cache.get('b')).toBeUndefined();
  expect(cache.get('a')).toBe(1);
  expect(cache.get('c')).toBe(3);
});

test('updating an existing key moves it to front', () => {
  const cache = new LRUCache(2);
  cache.put('a', 1);
  cache.put('a', 2);
  expect(cache.get('a')).toBe(2);
  expect(cache.size).toBe(1);
});

test('capacity must be a positive integer', () => {
  expect(() => new LRUCache(0)).toThrow(RangeError);
  expect(() => new LRUCache(-1)).toThrow(RangeError);
});

test('has() reflects membership', () => {
  const cache = new LRUCache(2);
  cache.put('a', 1);
  expect(cache.has('a')).toBe(true);
  expect(cache.has('b')).toBe(false);
});
