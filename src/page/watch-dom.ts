import { page as vitestPage } from "vitest/browser";

// Vitest looks for an element that is not there yet again after 0, 20, 50, 100
// and then every 500 ms. A server function here takes a few, so an assertion
// saw most changes tens of milliseconds late. This has it look again on the
// next change of the document. After speed-features.ts of vitest-plugin-nextjs
// (storybookjs/e2e-stories).

// A test's own timers may be fake.
const setTimeout = globalThis.setTimeout;
const clearTimeout = globalThis.clearTimeout;
/** What changes without a mutation or an event, like a value that a script sets, is seen this late. */
const interval = 5;

const events = [
  "input",
  "change",
  "focusin",
  "focusout",
  "load",
  "error",
  "transitionend",
  "animationend",
];
const observed = { subtree: true, childList: true, attributes: true, characterData: true };

/** Resolves on the next change of the document from now on. */
export function nextChange(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of events) document.removeEventListener(type, done, true);
      resolve();
    };
    const observer = new MutationObserver(done);
    observer.observe(document, observed);
    for (const type of events) document.addEventListener(type, done, true);
    const timer = setTimeout(done, interval);
  });
}

const patched = Symbol.for("tanstack-cloudflare:watch-dom");
type Poll = (this: unknown, fn: (...args: unknown[]) => unknown, options?: object) => unknown;

/** Has `expect.poll()`, and so `expect.element()`, look again on every change of the document. */
export function watchPolls(expect: { poll?: unknown }, fakeTimers: () => boolean): void {
  const poll = expect.poll as Poll | undefined;
  if (!poll || patched in poll) return;
  function watching(this: unknown, fn: (...args: unknown[]) => unknown, options?: object) {
    // An interval of the caller's stays, and fake timers advance by it.
    if ((options as { interval?: number })?.interval !== undefined || fakeTimers()) {
      return poll!.call(this, fn, options);
    }
    let changed: Promise<void> | undefined;
    async function polled(this: unknown, ...args: unknown[]) {
      if (changed) await changed;
      try {
        return await fn.apply(this, args);
      } finally {
        changed = nextChange();
      }
    }
    return poll!.call(this, polled, { ...options, interval: 0 });
  }
  expect.poll = Object.assign(watching, { [patched]: true });
}

type Find = { strict?: boolean; timeout?: number };
type Locator = {
  elements(): Element[];
  findElement(options?: Find): Promise<Element>;
};

/** Has the locators of `vitest/browser` do the same. */
export function watchLocators(fakeTimers: () => boolean): void {
  let prototype = Object.getPrototypeOf(vitestPage.getByText("")) as Locator | null;
  while (prototype && !Object.hasOwn(prototype, "findElement")) {
    prototype = Object.getPrototypeOf(prototype) as Locator | null;
  }
  if (!prototype || patched in prototype.findElement) return;
  const vitest = prototype.findElement;
  type Runner = { runner?: { _deadline?: { derive(): number } } };
  const deadline = () =>
    (
      globalThis as { __vitest_browser_runner__?: Runner }
    ).__vitest_browser_runner__?.runner?._deadline?.derive();
  async function findElement(this: Locator, options: Find = {}): Promise<Element> {
    if (fakeTimers()) return vitest.call(this, options);
    const { strict = true, timeout = deadline() ?? 60_000 } = options;
    const start = performance.now();
    for (;;) {
      const elements = this.elements();
      if (elements.length === 1 || (elements.length > 1 && !strict)) return elements[0]!;
      // Vitest's own error, for more than one element and for none in time.
      if (elements.length > 1 || performance.now() - start >= timeout) {
        return vitest.call(this, { ...options, timeout: 0 });
      }
      await nextChange();
    }
  }
  prototype.findElement = Object.assign(findElement, { [patched]: true });
}
