/** A rate limit of `limit` calls per key, in each period of `period` seconds. */
export class RateLimit {
  readonly #limit: number;
  readonly #period: number;
  #window = 0;
  #counts = new Map<string, number>();

  constructor({ limit, period }: { limit: number; period: number }) {
    this.#limit = limit;
    this.#period = period * 1000;
  }

  reset(): void {
    this.#counts.clear();
  }

  async limit({ key }: { key: string }): Promise<{ success: boolean }> {
    const window = Math.floor(Date.now() / this.#period);
    if (window !== this.#window) this.#counts.clear();
    this.#window = window;
    const count = (this.#counts.get(key) ?? 0) + 1;
    if (count > this.#limit) return { success: false };
    this.#counts.set(key, count);
    return { success: true };
  }
}
