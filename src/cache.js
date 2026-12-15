/**
 * From-scratch LRU cache: a Map for O(1) key lookup plus a doubly
 * linked list for O(1) reordering, same technique as the "design an
 * LRU cache" interview question -- not Map's insertion-order trick,
 * built explicitly with Node objects so the mechanics are visible.
 *
 * Concurrency note: unlike the Python version, this class needs NO
 * locks. Node runs JavaScript on a single thread; a synchronous
 * method call here always runs to completion before any other JS
 * code (including another "worker" loop) gets a turn. Locks in the
 * Python original exist specifically because OS threads can be
 * preempted mid-method -- that risk doesn't exist here.
 */

class Node {
  constructor(key = null, value = null) {
    this.key = key;
    this.value = value;
    this.prev = null;
    this.next = null;
  }
}

class LRUCache {
  constructor(capacity = 128) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError('capacity must be a positive integer');
    }
    this.capacity = capacity;
    this.map = new Map();

    // Sentinel head/tail nodes remove edge cases at the list ends.
    this.head = new Node();
    this.tail = new Node();
    this.head.next = this.tail;
    this.tail.prev = this.head;
  }

  #remove(node) {
    node.prev.next = node.next;
    node.next.prev = node.prev;
  }

  #addFront(node) {
    node.next = this.head.next;
    node.prev = this.head;
    this.head.next.prev = node;
    this.head.next = node;
  }

  get(key) {
    const node = this.map.get(key);
    if (node === undefined) return undefined;
    this.#remove(node);
    this.#addFront(node);
    return node.value;
  }

  put(key, value) {
    const existing = this.map.get(key);
    if (existing !== undefined) {
      existing.value = value;
      this.#remove(existing);
      this.#addFront(existing);
      return;
    }

    if (this.map.size >= this.capacity) {
      const lru = this.tail.prev;
      this.#remove(lru);
      this.map.delete(lru.key);
    }

    const node = new Node(key, value);
    this.map.set(key, node);
    this.#addFront(node);
  }

  has(key) {
    return this.map.has(key);
  }

  get size() {
    return this.map.size;
  }
}

module.exports = { LRUCache };
