// Vitest's fake `Date` is a class of its own, behind a proxy. So for no date
// `date.constructor === Date`, which is how the serializer of TanStack Start
// finds one: a loader that returns a date fails as soon as a test sets the
// time. This gives the fake one the prototype of the real one, so that every
// date is a `Date`: of the test, of the app, and from before the time was set.

const RealDate = globalThis.Date;

function fakeDate(Fake: DateConstructor): DateConstructor {
  function FakeDate(...args: []) {
    if (!new.target) return Fake();
    const given = args.length ? args : [Fake.now()];
    return Reflect.construct(RealDate, given, new.target) as Date;
  }
  FakeDate.prototype = RealDate.prototype;
  // `now()`, `UTC()`, and what else the fake one has.
  return Object.setPrototypeOf(FakeDate, Fake) as DateConstructor;
}

let current = RealDate;

/** Once per tab. */
export function keepDates(): void {
  Object.defineProperty(globalThis, "Date", {
    configurable: true,
    get: () => current,
    set(value: DateConstructor) {
      current = value === RealDate ? RealDate : fakeDate(value);
      Object.defineProperty(RealDate.prototype, "constructor", {
        value: current,
        configurable: true,
        writable: true,
      });
    },
  });
}
