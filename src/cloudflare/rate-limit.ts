/**
 * A rate limit of `limit` calls per key, in each period of `period` seconds.
 * The first period starts with the first call. Cloudflare's go by the clock,
 * and a test that runs as one ends would now and then get more calls.
 */
export class RateLimit {
  readonly #limit: number;
  readonly #period: number;
  #start = 0;
  #counts = new Map<string, number>();

  constructor({ limit, period }: { limit: number; period: number }) {
    this.#limit = limit;
    this.#period = period * 1000;
  }

  reset(): void {
    this.#counts.clear();
  }

  async limit({ key }: { key: string }): Promise<{ success: boolean }> {
    const passed = Date.now() - this.#start;
    // Also when a test sets the clock back.
    if (passed < 0 || passed >= this.#period) this.reset();
    if (!this.#counts.size) this.#start = Date.now();
    const count = (this.#counts.get(key) ?? 0) + 1;
    if (count > this.#limit) return { success: false };
    this.#counts.set(key, count);
    return { success: true };
  }
}
