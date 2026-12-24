/** In-memory FIFO queue. Runs at most `concurrency` jobs at a time; pending jobs are lost on restart. */
export class MemoryQueue {
  readonly #concurrency: number;
  readonly #waiting: (() => void)[] = [];
  #idleWaiters: (() => void)[] = [];
  #running = 0;

  constructor(options: { concurrency?: number } = {}) {
    const { concurrency = 1 } = options;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError("MemoryQueue: concurrency must be an integer >= 1");
    }
    this.#concurrency = concurrency;
  }

  /** Jobs running now. */
  get running(): number {
    return this.#running;
  }

  /** Jobs waiting for a free slot. */
  get waiting(): number {
    return this.#waiting.length;
  }

  /** Resolves or rejects with the job's own result. A failed job never stops the queue. */
  add<T>(job: () => Promise<T> | T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.#waiting.push(() => {
        void (async () => {
          try {
            resolve(await job());
          } catch (error) {
            // Forward the job's own rejection reason untouched.
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            reject(error);
          } finally {
            this.#running--;
            this.#next();
          }
        })();
      });
      this.#next();
    });
  }

  /** Resolves when nothing is running or waiting. */
  onIdle(): Promise<void> {
    if (this.#running === 0 && this.#waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.#idleWaiters.push(resolve));
  }

  #next(): void {
    while (this.#running < this.#concurrency) {
      const start = this.#waiting.shift();
      if (!start) break;
      this.#running++;
      start();
    }
    if (this.#running === 0 && this.#waiting.length === 0) {
      const waiters = this.#idleWaiters;
      this.#idleWaiters = [];
      for (const wake of waiters) wake();
    }
  }
}
