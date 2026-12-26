// The headers and the cookies of the requests that the browser sends to the
// app. `sendRequest()` in app-requests.ts writes them on each request, and puts
// the `Set-Cookie` headers of the response back into the store.
//
// The store is the browser's cookie jar, and `document.cookie` of the test's
// document is a view of it, as in a browser: a script of the page reads the
// cookies that are not `HttpOnly`, and the cookie it writes goes into the
// store. The browser's own cookie jar has none of the app's cookies.
//
// A cookie has a name, a value, a path and an end, as in a browser, and
// `HttpOnly` keeps it from the scripts of the page. Its `Domain`, `Secure` and
// `SameSite` do not count: every request here is of the app to itself, as if
// that were at one `https:` origin. The store keeps a value as the server
// wrote it, so a request carries what a browser would send.

/** A name and a value: of a `cookie` header, or of a `Set-Cookie` before its first `;`. */
function pairOf(text: string): [name: string, value: string] {
  const at = text.indexOf("=");
  // Without a `=` it is a value without a name, as a browser reads it.
  return at === -1 ? ["", text.trim()] : [text.slice(0, at).trim(), text.slice(at + 1).trim()];
}

/** The name of an attribute of a `Set-Cookie`, in lower case, and its value. */
function attributeOf(text: string): [name: string, value: string] {
  const at = text.indexOf("=");
  return at === -1
    ? [text.trim().toLowerCase(), ""]
    : [text.slice(0, at).trim().toLowerCase(), text.slice(at + 1).trim()];
}

// The time of an `Expires`, for a date a browser takes: one with a time of
// day and the name of a month. `Date.parse()` takes more, like `0` for the
// year 2000, where a browser ignores the attribute.
function expiresAt(value: string): number | undefined {
  if (!/\d{1,2}:\d{1,2}:\d{1,2}/.test(value)) return undefined;
  if (!/jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i.test(value)) return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : time;
}

// When the cookie of these attributes ends: by its `Max-Age`, or else its
// `Expires`. The last of each counts, as in a browser. By the clock of the
// test, which may be fake.
function endOf(attributes: [name: string, value: string][]): number {
  let maxAge: number | undefined;
  let expires: number | undefined;
  for (const [name, value] of attributes) {
    if (name === "max-age" && /^-?\d+$/.test(value)) maxAge = Number(value);
    if (name === "expires") expires = expiresAt(value) ?? expires;
  }
  if (maxAge !== undefined) return maxAge <= 0 ? -Infinity : Date.now() + maxAge * 1000;
  return expires ?? Infinity;
}

type Cookie = { name: string; value: string; path: string; end: number; httpOnly: boolean };

/** Whether a browser sends a cookie of the path `path` to `pathname`. */
const isUnder = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(path.endsWith("/") ? path : `${path}/`);

/** The path of a cookie that names none: the directory of what set it. */
const directoryOf = (pathname: string) => pathname.slice(0, pathname.lastIndexOf("/")) || "/";

/** The cookies as a `cookie` header, or as `document.cookie` has them. */
const serialize = (cookies: Cookie[]) =>
  cookies.map(({ name, value }) => (name ? `${name}=${value}` : value)).join("; ");

/**
 * What the browser's requests to the app carry, besides what a browser adds
 * itself. One for the document, from what the test opened until the test
 * ends: `cleanup()` makes a new one.
 */
export class PageStore {
  /** The `headers` of what the test opened, until it opens something else. */
  headers = new Headers();
  /** The app's cookies: one per name and path. */
  readonly #cookies = new Map<string, Cookie>();

  /** Sets the cookies of a `cookie` header, as a `Set-Cookie` of each would, for the whole app. */
  seed(cookie: string): void {
    // Each pair is a `Set-Cookie` without attributes.
    this.receive(cookie.split(";"), "/");
  }

  /** Sets and deletes cookies by the `Set-Cookie` headers of a response of the app. */
  receive(setCookies: Iterable<string>, pathname: string): void {
    for (const setCookie of setCookies) this.#set(setCookie, pathname, false);
  }

  /**
   * Sets or deletes a cookie as a script of the page does, with
   * `document.cookie`. As in a browser, a script cannot write an `HttpOnly`
   * cookie, nor change or delete one.
   */
  write(setCookie: string, pathname: string): void {
    this.#set(setCookie, pathname, true);
  }

  /** The `cookie` header of a request: empty without cookies. */
  cookieHeader(pathname: string): string {
    return serialize(this.#for(pathname));
  }

  /** What `document.cookie` has: the cookies that are not `HttpOnly`. */
  documentCookie(pathname: string): string {
    return serialize(this.#for(pathname).filter(({ httpOnly }) => !httpOnly));
  }

  /** The longest path first, as a browser sends them. */
  #for(pathname: string): Cookie[] {
    const now = Date.now();
    return Array.from(this.#cookies.values())
      .filter(({ path, end }) => end > now && isUnder(pathname, path))
      .sort((a, b) => b.path.length - a.path.length);
  }

  #set(setCookie: string, pathname: string, byScript: boolean): void {
    const [pair = "", ...rest] = setCookie.split(";");
    const [name, value] = pairOf(pair);
    if (!name && !value) return;
    const attributes = rest.map(attributeOf);
    const httpOnly = attributes.some(([name]) => name === "httponly");
    const named = attributes.findLast(([name]) => name === "path")?.[1];
    const path = named?.startsWith("/") ? named : directoryOf(pathname);
    const key = `${name};${path}`;
    const old = this.#cookies.get(key);
    if (byScript && (httpOnly || (old?.httpOnly && old.end > Date.now()))) return;
    const end = endOf(attributes);
    if (end <= Date.now()) this.#cookies.delete(key);
    else this.#cookies.set(key, { name, value, path, end, httpOnly });
  }
}
