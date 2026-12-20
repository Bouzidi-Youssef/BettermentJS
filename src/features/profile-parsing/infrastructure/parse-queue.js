// Bounded AI-parse queue: caps concurrent provider requests, serializes
// jobs per author, coalesces duplicate in-flight work by key, caches
// recent successful results by key, and rejects with QUEUE_FULL instead
// of growing without bound during a reaction burst.

export function createParseQueue({
  concurrency = 2,
  maxQueue = 100,
  cacheTtlMs = 10 * 60 * 1000,
  maxCacheEntries = 200,
  now = () => Date.now(),
} = {}) {
  const limit = Math.max(1, Math.floor(concurrency) || 1);
  const queueLimit = Math.max(1, Math.floor(maxQueue) || 1);
  const jobs = new Map(); // key -> job (queued or active), for coalescing
  const waiting = []; // FIFO of not-yet-started jobs
  const active = new Set();
  const activeAuthors = new Set();
  const cache = new Map(); // key -> { value, expiresAt }

  function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= now()) {
      cache.delete(key);
      return undefined;
    }
    return hit.value;
  }

  function cacheSet(key, value) {
    if (!key || value === null || value === undefined) return;
    cache.delete(key);
    cache.set(key, { value, expiresAt: now() + cacheTtlMs });
    while (cache.size > maxCacheEntries) {
      cache.delete(cache.keys().next().value);
    }
  }

  function pump() {
    while (active.size < limit) {
      const index = waiting.findIndex((job) => !job.authorKey || !activeAuthors.has(job.authorKey));
      if (index === -1) return;
      const [job] = waiting.splice(index, 1);
      active.add(job);
      if (job.authorKey) activeAuthors.add(job.authorKey);
      run(job);
    }
  }

  async function run(job) {
    try {
      const value = await job.task();
      cacheSet(job.key, value);
      job.resolve(value);
    } catch (err) {
      job.reject(err);
    } finally {
      active.delete(job);
      if (job.authorKey) activeAuthors.delete(job.authorKey);
      if (job.key && jobs.get(job.key) === job) jobs.delete(job.key);
      pump();
    }
  }

  function enqueue(key, authorKey, task) {
    if (key) {
      const cached = cacheGet(key);
      if (cached !== undefined) return Promise.resolve(cached);
      const existing = jobs.get(key);
      if (existing) return existing.promise;
    }
    if (waiting.length >= queueLimit) {
      const err = new Error('AI parse queue is full');
      err.code = 'QUEUE_FULL';
      return Promise.reject(err);
    }
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    const job = { key: key || null, authorKey: authorKey || null, task, promise, resolve, reject };
    if (job.key) jobs.set(job.key, job);
    waiting.push(job);
    pump();
    return promise;
  }

  return {
    enqueue,
    stats: () => ({ active: active.size, waiting: waiting.length, cached: cache.size }),
  };
}
