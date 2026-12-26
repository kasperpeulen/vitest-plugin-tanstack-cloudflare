// Vitest's fake `Date` is a class of its own, behind a proxy. So for no date
// `date.constructor === Date`, which is how the serializer of TanStack Start
// (`seroval`) finds one: a loader that returns a date fails as soon as a test
// sets the time. This gives the fake one the prototype of the real one, so that
// every date is a `Date`: of the test, of the app, and from before the time was
// set. Temporary until `lxsmnsyc/seroval` checks `instanceof Date`.

const RealDate = globalThis.Date;

function isFakeDate(value: unknown): value is DateConstructor {
  return typeof value === "function" && (value as { isFake?: boolean }).isFake === true;
}

function fakeDate(Fake: DateConstructor): DateConstructor {
  function Date(...args: []) {
    if (!new.target) return Fake();
    const given = args.length ? args : [Fake.now()];
    return Reflect.construct(RealDate, given, new.target) as Date;
  }
  Date.prototype = RealDate.prototype;
  // `now()`, `UTC()`, and what else the fake one has.
  Object.setPrototypeOf(Date, Fake);
  // Keep `instanceof` working for `class Sub extends Date`.
  Object.defineProperty(Date, Symbol.hasInstance, {
    value: Function.prototype[Symbol.hasInstance],
    configurable: true,
  });
  return Date as unknown as DateConstructor;
}

let current = RealDate;

/** Once per tab. */
export function keepDates(): void {
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    get: () => current,
    set(value: DateConstructor) {
      const fake = isFakeDate(value);
      current = fake ? fakeDate(value) : value;
      Object.defineProperty(RealDate.prototype, "constructor", {
        value: fake ? current : RealDate,
        configurable: true,
        writable: true,
      });
    },
  });
}

const realNow = RealDate.now;
let lastNow = 0;

/**
 * What `read` returns with a real clock that never says the same time twice,
 * also while a test has set the time or spies on `Date.now()`.
 */
export function withRealClock<T>(read: () => T): T {
  const before = current;
  const now = () => (lastNow = Math.max(lastNow + 1, realNow()));
  current = class extends RealDate {
    static override now = now;
  } as unknown as DateConstructor;
  try {
    return read();
  } finally {
    current = before;
  }
}
