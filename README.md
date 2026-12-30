# vitest-plugin-tanstack-cloudflare

[![CI](https://github.com/kasperpeulen/vitest-plugin-tanstack-cloudflare/actions/workflows/ci.yml/badge.svg)](https://github.com/kasperpeulen/vitest-plugin-tanstack-cloudflare/actions/workflows/ci.yml)

Test a whole [TanStack Start](https://tanstack.com/start) app on [Cloudflare Workers](https://workers.cloudflare.com) in one browser tab: the test, the Worker, its database and the page.

```ts
test("signs up", async () => {
  await renderServer({ url: "/sign-up" });

  await page.getByLabelText("Name").fill("Ada");
  await page.getByLabelText("Email").fill("ada@example.com");
  await page.getByLabelText("Password").fill("correct horse");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect.element(page.getByText("Welcome, Ada!")).toBeInTheDocument();
  expect(await env.DB.prepare("select name from users").first("name")).toBe("Ada");
});
```

This is a real request to your Worker, real SQL, HTML of the server that React hydrates, and a real server function behind the button. The app has no mocks, and nothing runs outside of the tab, so there is no server to start and no database to empty.

> [!WARNING]
> Experimental, and not on npm yet. Install the latest commit of `main`:
> `pnpm add -D https://pkg.pr.new/kasperpeulen/vitest-plugin-tanstack-cloudflare@main`,
> or that of any other one with its hash in place of `main`.

## How fast

The 500 tests of [`examples/notes`](examples/notes), an app with accounts and notes, on a Ryzen 7 255 with 16 threads. The time is that of the whole command, start included, with a warm cache.

|                                                | 500 tests | per test | with one worker |
| ---------------------------------------------- | --------: | -------: | --------------: |
| Fast mode                                      | **5.3 s** |    11 ms |          12.4 s |
| Fidelity mode, with SSR and hydration          | **6.1 s** |    12 ms |          13.9 s |
| Playwright, with the built Worker in `workerd` |    58.2 s |   116 ms |                 |

Medians of five rounds, in which each took its turn. The slowest and the fastest run of a row are at most 12% apart. All have 8 workers, half of the threads. The time per test is the total divided by 500: with one worker, a test takes 25 ms in fast mode. With 1000 [screenshots](#screenshots), fast mode took 18 s with 4 workers, in one run on a busier computer.

The [tests of Playwright](examples/notes/tests/playwright) do the same, one for one. They share one Worker and one database, so each signs up people of its own.

Measure it on your own computer, from `examples/notes`: `node benchmark.mjs 5`.

The same 500 tests exist for Next.js, for the plugin that this one comes from, [`@kasperpeulen/vitest-plugin-rsc`](https://www.npmjs.com/package/@kasperpeulen/vitest-plugin-rsc). In turn on the same computer, in fast mode with 6 tabs, and by the `Duration` that Vitest prints, those took 7.7 s where these took 4.8 s, and 17.6 s where these took 15.3 s with the screenshots of both in one local Chromium. Next.js does more for a page than TanStack Start, so this compares more than the plugins.

## Set up

You need Vite 8.4, [Vitest 5.1 in Browser Mode](https://vitest.dev/guide/browser/) and TanStack Start 1.170 or later.

```ts
// vitest.config.ts
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { tanstackCloudflare } from "vitest-plugin-tanstack-cloudflare";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // In place of `cloudflare()` and `tanstackStart()` of your vite.config.ts.
  plugins: [tanstackCloudflare({ d1: { DB: { migrations: "drizzle" } } }), react()],
  test: {
    // Test files share a tab. The plugin closes the page and resets the bindings after each test.
    isolate: false,
    maxWorkers: "50%",
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
```

Run it as `NODE_COMPILE_CACHE=node_modules/.cache/node vitest`: Node.js then keeps the compiled code of Vitest and Vite, and every start after the first takes 0.1 s less.

[`examples/notes`](examples/notes) is an app with accounts, notes and 500 tests.

### Options

| Option              | What it is                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `main`              | The module of your Worker. Default: TanStack Start's own, or your `src/server.ts`                                    |
| `d1`                | Databases, with the directory of their migrations, of drizzle-kit or wrangler                                        |
| `r2`                | Names of buckets                                                                                                     |
| `rateLimits`        | `{ LIMIT: { limit: 10, period: 60 } }`                                                                               |
| `durableObjects`    | The class that `main` exports, by the name of its binding: `{ ROOM: "Room" }`                                        |
| `workflows`         | The same for workflows                                                                                               |
| `vars`              | Variables and secrets                                                                                                |
| `start`             | The options of `tanstackStart()`                                                                                     |
| `mode`              | [`"fidelity"` or `"fast"`](#two-modes). The environment variable `TANSTACK_CLOUDFLARE_MODE` wins                     |
| `serverEnvironment` | For a [static build](#without-vitest-and-as-a-static-build): the Vite environment of your pages. Default: `"client"` |

For any other binding, use a fake. Put it in a setup file, with a [`snapshot()`](#in-a-test) after it: `env.IMAGES = …; snapshot();`.

### In a test

From `vitest-plugin-tanstack-cloudflare/test`:

- `renderServer({ url, headers, ssr })` opens a page as a browser does. It resolves once React has rendered it.
- `handleRequest(url, init)` sends a request to the Worker, with the cookies of the page, and gives you the response.
- `page` has the locators of Vitest, answered in the document itself instead of over a connection to Playwright. Its clicks and keys are [events that a script dispatches](https://www.npmjs.com/package/@kasperpeulen/dom-locators). For those of a real mouse, use `page` of `vitest/browser`, which is slower.
- `snapshot()` in a setup file or at the top of a test file: every test of the file starts with the databases and `env` as they are now.
- `runDurableObjectAlarm(stub)` runs the alarm of a Durable Object now.
- `newBrowserContext()` is another visitor, without cookies and with an empty storage. The databases stay, and so does a spy on `fetch`.
- `cleanup()` does what the plugin does after every test: it closes the page and resets the bindings.

`env` and `exports` of `cloudflare:workers` are the Worker's own, also in a test. `drizzle(env.DB)` works in both.

## Two modes

|                                                    | `fidelity`, the default | `fast`                    |
| -------------------------------------------------- | ----------------------- | ------------------------- |
| Server functions, loaders, API routes, cookies     | ✓                       | ✓                         |
| The Worker answers the request for the page itself | ✓                       | with `ssr: true`          |
| HTML of the server, and its hydration              | ✓                       | with `ssr: true`          |
| Modules of the app's browser code, and its CSS     | fresh for every page    | shared within a test file |

Set it with `mode`, or with the environment variable `TANSTACK_CLOUDFLARE_MODE`, which wins. So a project can have `mode: "fast"` in its config for while you work, and run `TANSTACK_CLOUDFLARE_MODE=fidelity vitest run` in CI. Only there you see a hydration error, or a redirect that your Worker makes before the router starts. In both modes React and your app are production builds.

> [!IMPORTANT]
> In fast mode there is no HTML of the server, so a test of that HTML, like of an `og:image` or another `<meta>` for who shares the page, sees what the browser made of it, and can pass while the server has it wrong. Ask for the HTML in such a test: open the page with `renderServer({ url, ssr: true })`, or read what the Worker sends with `await (await handleRequest(url)).text()`. Both work in both modes.

`expect.element()`, `expect.poll()` and the locators look again as soon as the document changes, where Vitest waits 50 ms, or up to half a second for a locator. `watchDom: false` turns that off.

### Only the tests of a change

`vitest --changed`, `vitest related` and watch mode run the tests that a change can reach, in both modes. A test does not import the page it opens, so the plugin reads that off the code. A test file counts as importing:

- **the pages it opens or names**: `renderServer({ url: "/notes" })`, `handleRequest("/api/notes")`, or any other string or template literal that is the path of a route. `` `/notes/${id}` `` is every route that it can be, with one part of the path for `${id}`.
- **the pages that those lead to**, in one step: with `<Link to="/notes/$id">`, `redirect({ to: "/sign-in" })`, `fetch("/api/notes")` or an `href`, in the code of the page or in what it imports, like a server function.
- **what those pages are in**: their layouts, the router and the Worker.

And everything that these import. A change of a migration, of `public/`, or of a file in `src/` that is not a script, like a stylesheet, an image or a `.bin`, runs every test. A change of a screenshot runs the test file that it is of.

So does everything a test file imports. But of the pages that a helper names, only the ones it opens itself count, as in `renderServer({ url: "/sign-in" })`. A URL that it gets, as in `open("/notes")`, is one that the test names.

A test file that names no page has all pages that its helpers name, without those that they lead to. Keep such a helper outside of `src/`: what a test imports from there is the app, and names no page for it. So give a test that visits a list of pages a list of its own: ten test files that share one list all run for a change of any page in it. And if such a test file has a `renderServer({ url })` itself, that can be any page.

In [`examples/notes`](examples/notes), a change of the profile page runs 7 of the 22 test files, and one of the page that edits a note 8. A change of the list of notes, which almost every page links to, runs all.

**It can miss a test, so have CI run all of them.** It does not see:

- a page that a test only gets to in two steps or more, or through a link in a layout, like a menu. Of the 69 times that a test file of `examples/notes` gets to a page, it misses 6. Name the page in the test, as in `expect(location.pathname).toBe("/profile")`, and it counts;
- a path that is not whole in the code of the app: a `to` like `./edit`, one that the code puts together, or one without any text, like `` `/${slug}` ``. And `/` only counts there as a `to`, `href` or `url`, as it is mostly something else;
- a page that only a helper names, if the test file names another one: `openNote(1)`, with an ``open(`/notes/${id}`)`` in the helper. With a `renderServer()` there it counts;
- a URL that a test file has from elsewhere or puts together, if it names another page or opens it with a helper;
- a `basepath` that is not in `start.router` of the plugin's options, or another rewrite of the URL, if the test file names another page or opens it with a helper, or a route takes the URL as it is;
- a route that no test opens, names, or gets to in one step. `--changed` then says "No affected test files found", and watch mode runs every test;
- a file outside of `src/` and `public/` that no code imports, like one that a Vite plugin of yours reads: add it to `forceRerunTriggers`;
- a stylesheet, a font or an image outside of `src/` and `public/` that only a stylesheet has;
- a new version of a package in the lockfile, or a file that is gone when no other file changed with it.

Watch mode reads the code after its first run. A change before that, a second or so in a big app, runs every test. It does not make the route tree anew: for a new route, have `vite dev` running, or start Vitest again.

## Screenshots

```ts
// vitest.vrt.config.ts
import { screenshots } from "vitest-plugin-tanstack-cloudflare/screenshots";
import { mergeConfig } from "vitest/config";
import config from "./vitest.config.ts";

export default mergeConfig(config, {
  plugins: [screenshots()],
  test: { maxWorkers: 4 },
});
```

Now every test that passes also compares the page it leaves open with two references: a phone of 390 pixels wide and a laptop of 1366. Write the references with `vitest run -c vitest.vrt.config.ts -u`.

When a test checks one part of a long page, like a dialog or a form error, compare only that part:

```ts
import { page, renderServer, screenshotOf } from "vitest-plugin-tanstack-cloudflare/test";

test("a wrong password says so", async () => {
  await renderServer({ url: "/sign-in" });
  // …
  screenshotOf(page.getByRole("form", { name: "Sign in" }));
});
```

That is faster than capturing the whole page, and changes elsewhere on the page rarely fail the test: only what shows behind the edge or the round corners of the part still counts. `screenshotOf` takes a locator or a function that returns an element, and looks it up after the test for each screenshot. Without `screenshots()` it does nothing, so the test also runs in your other config.

All tabs share one Chromium, so more than about four tabs take more memory and CPU, and hardly any less time.

One pixel that differs fails the test, and that works because every machine renders the same ones:

- Chromium runs in a `linux/amd64` [image](docker/Dockerfile), one for each run, pinned by its digest. It has the Chromium and the fonts of Playwright's own image, and none of its other browsers: a download of 350 MB and not 999 MB. The first run starts the container, and it stays up for the next. You need Docker, `playwright` 1.66.0 like the image, and on a Mac [host networking](https://docs.docker.com/engine/network/drivers/host/#docker-desktop) on. The container gets a copy of your `playwright-core`, so with Yarn Plug'n'Play, run `yarn unplug playwright-core -R`.
- Flags of Chromium turn off what depends on the CPU or on the frame before.
- A capture waits for fonts, images and the page's own reaction to its size, and for nothing else. So end a test with an assertion on what the page shows, and not on its URL.
- A page that a test opens renders once all fonts of its CSS have loaded. So what measures its text measures the same font in any order of the tests. A font that takes more than 5 seconds fails the test. This is not for a page that the test goes to from there, with CSS of its own. And `font-display: optional` becomes `swap`: otherwise a font only shows if it is there within 100 ms.

At its end a run says how many screenshots it compared. It fails when all tests of a file passed and one of its screenshots was not compared, or when the test file of a screenshot is gone. So a green run has looked at all of them, and a renamed test leaves none behind: delete those yourself. A test file with a test that was skipped, as with `-t`, is not checked for this.

Chromium can make a small image from a larger one that it still has, a few shades off. So every `<img>` loads its bitmap anew, and what the tab showed before does not matter. For a background of the CSS it still does: when tests show the same bitmap in two sizes that way, use a file for each size.

The page is at `http://127.0.0.1` then, not at `localhost`. A Worker that checks its host has to allow both.

Keep the references in [Git LFS](https://git-lfs.com), with this in `.gitattributes`:

```
**/__screenshots__/**/*.png filter=lfs diff=lfs merge=lfs -text
```

The [CI of this repository](.github/workflows/ci.yml) keeps the LFS objects in a cache, so a run only downloads new ones. Its first step starts the `docker pull` of the image in the background, so the download overlaps with the checkout and the install: do the same in yours. It compares 1000 screenshots on a [Ubicloud](https://www.ubicloud.com) runner with references that were made on another computer. The whole job took 76 seconds on `ubicloud-standard-4`, in fast mode with four tabs.

## Without Vitest, and as a static build

A page of your own can run the app too, like a story of a component workshop. Import `standalone` before anything else:

```ts
import "vitest-plugin-tanstack-cloudflare/standalone";
import { env } from "cloudflare:workers";
import { newBrowserContext, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

async function open() {
  await newBrowserContext();
  await env.DB.prepare("insert into users (name) values ('Ada')").run();
  await renderServer({ url: "/profile" });
}
void open();
```

This works with `vite dev`, and `vite build` makes it a directory of files, for any static host: the Worker, its migrations and SQLite are in it. [`test/static`](test/static) builds one, and opens it in Chromium and WebKit.

- **The first page brings all code of the Worker**, in one file, as on Cloudflare. Every next page is there without a request, except for its images and styles.
- **Everyone can read what is in the build**: the code of your Worker, its migrations and the `vars`. Give it made-up values, and put it behind a login if the code is not public.
- **Give it a domain of its own**, at `https:` or `localhost`. A page takes the URL of the app that it shows, like `/profile`, and a reload asks the static host for a file with that name.
- **What is in `assets/` or `public/` is a file, and any other URL is the app's.** So do not have your build put images, fonts or stylesheets elsewhere.
- **A Service Worker** passes what an `<img>`, a `<video>` or a font asks for to the page that shows it, and the app's Worker answers there. A page has only one Service Worker, so another one, like that of MSW, does not go with it.
- **In Safari, frames that ask for one URL at the same time get one image**, that of the first frame. So give a photo that differs between two of them another name.
- **With a dev server, the frame that opened last answers for the images of all frames**: a cookie says which one asks, and they share it.
- **A CSS file that your page imports itself is the page's**, and steps aside for a page of the app. What a module in `src/` or `node_modules/` imports is the app's. With a dev server, CSS that a plugin makes, like `virtual:uno.css`, is only the app's.
- **Keep `await renderServer()` out of the top level of a module.** In a build, what the app loads later can wait for that module.
- **Caching:** the names of the files in `assets/` have a hash, so browsers can keep those forever. Serve the rest with `no-cache`.
- **A build tool with a Vite environment of its own** for its pages, like Turbobook, gives its name as `serverEnvironment`. The app's browser code is built before it, and its files come with those of that environment.
- Fast mode does not share modules between the pages of a build.

Such a page can also show what the app does to a D1 database. Next to the API of D1, the binding here has `watch()` and `query()`, with the types from `/test`:

```ts
import type { LocalD1Database } from "vitest-plugin-tanstack-cloudflare/test";

const db = env.DB as unknown as LocalD1Database;
const stop = db.watch((writes) => console.log(writes));
// [[{ table: "users", columns: ["id", "name"], total: 1,
//     rows: [{ type: "update", old: [1, "Ada"], new: [1, "Grace"] }] }]]

db.query([{ sql: "select token as t from session", params: [], origins: true }])[0].results.origins;
// [{ table: "session", column: "token" }]
```

- **`watch()`** gives the rows of every transaction that is committed, for each of its queries, with those of triggers and foreign keys, but not those of a `CREATE TABLE … AS SELECT`. It has the first 100 rows of a table for each statement, and `total` counts them all. It goes on after a reset, and costs nothing when nobody watches.
- **`origins`** says of which column every column of the result is, whatever name the query gives it. It is `null` for an expression, for the values of a function like `json_each()`, and for a query or a view with a `UNION`, `INTERSECT` or `EXCEPT`, as SQLite then knows it of one side only. So to hide a secret, hide what is `null` too. A generated column is a column of its own.

## How it works

Vitest runs your tests in Vite's `client` environment. The plugin makes that the environment of your _server_, so a test and the Worker share their modules, `env` included. The browser code of your app gets an environment of its own, that Vite's module runner evaluates in the same tab. TanStack Start's own Vite plugin compiles both.

`renderServer()` has the Worker answer a request, puts the HTML in the document and runs the client entry of the app. The plugin plays the browser in between: it keeps the cookies, follows redirects, and catches the links and forms that would load another page.

What a tab does not have, it adds:

- **D1** is [SQLite in WebAssembly](https://sqlite.org/wasm), in memory. The frames of a tab share its compiled code, and each has its own memory. After each test it goes back to a copy of its pages, which takes less than a millisecond.
- **R2, rate limits, Durable Objects, WebSockets and workflows** are small implementations in [`src/cloudflare`](src/cloudflare). [The same tests](test/conformance) run on them and on `workerd`, with Cloudflare's own Vitest plugin. One thing differs on purpose: the period of a rate limit starts with the first call, and not by the clock, so a test cannot run into the next one.
- **`AsyncLocalStorage`** comes from a transform of async functions and `Promise.all`, and requests that take turns.
- **`Request` and `Response`** of the server keep the `Cookie` and `Set-Cookie` headers that a browser hides.

## On a real app

I ran it on a copy of a production app with 72 tables, Better Auth, Tailwind, Sentry, a Durable Object for chats and four workflows.

- **11 new scenarios pass, in both modes.** Among them: search in the menu, a login through the form that returns to where you were going, drafts, a photo in R2 that an `<img>` shows and a player reads in pieces, and a login that is refused after ten attempts.
- **381 of its own 520 tests for `workerd` pass in the tab, unchanged.** The others use what only `workerd` or Node.js has, like the `IMAGES` binding, `Buffer` and `runInDurableObject()`, or replace a module of TanStack Start or the global `window`.

A big app takes seconds to load the first time in a tab: 2 to 3 for this one. After that most of its scenarios take 40 to 500 ms.

## Limits

- **With fake timers, move the clock yourself.** The `page` of this package waits on the real one, where that of `vitest/browser` moves the fake one along.
- **A spy on `fetch` is for one test.** It sees what the page asks for, and what the Worker asks of other sites, but not what the Worker asks of itself. Set it in the test or a `beforeEach`: every test starts with a `fetch` of its own. A module that imports `vitest` has the `fetch`, `Request` and `Response` of the browser, as a test file does. Any other module that a test imports has those of the Worker.
- **Requests take turns.** A tab cannot follow `AsyncLocalStorage` through requests at once. So a request that waits for another one of the page waits forever, a response that stays open holds up the next one for 5 seconds, and `test.concurrent` does not work.
- **The Worker gets what `fetch`, `WebSocket`, links, forms and elements like `<img>` ask for.** `XMLHttpRequest`, `EventSource`, `sendBeacon()`, an `<iframe>`, a script or stylesheet at a URL of the Worker, and everything a Web Worker asks for get to Vite's dev server.
- **What a Web Worker imports is compiled as code of the Worker**: `import.meta.env.SSR` is `true` there, and `typeof location` is `"undefined"`. The file that it starts with is not.
- **A `fetch` of the Worker to another site is the tab's**, so CORS counts. Mock such a service, with [MSW](https://mswjs.io) or a spy on `fetch`.
- **What a module of the Worker keeps in a variable stays** for the next test, as in an isolate of Cloudflare.
- **The page shows once the server has written all of its HTML**, so a test does not see it stream in.
- **The tab has one history.** `history.back()` past the first page of a test gets to those of the tests before it.
- **It is not `workerd`.** Limits on CPU, memory and subrequests are not there, and `meta.rows_read` of D1 counts the rows it returns, not the ones it scans. Packages for Node.js work as far as they work in a browser.
- **The app cannot leave its origin.** A redirect to another site fails the test.
- **Nothing waits for a clock.** The `sleep` of a workflow is over at once, a retry has no delay, and an alarm of a Durable Object only goes off with `runDurableObjectAlarm()`.
- **`new Request()` in a test file is the browser's**, which drops a `Cookie` header. Use `handleRequest()`.
- **Chromium, and Safari from 26.2**, on iOS too, for the Navigation API. The tests of this repository run in Chromium and in Playwright's WebKit on Linux, and not on an iPhone. Firefox is not tested.
- **WebKit allows 100 changes of the history in 10 seconds**, for all frames of a tab together, and throws after that. A page takes about three. So run a big suite in Chromium, and a small part of it in WebKit.
- Queues, KV, Images, Hyperdrive, AI and other bindings are not there yet.

## Work on it

```sh
pnpm install
pnpm exec playwright install --only-shell chromium webkit
pnpm test                            # the bindings in the tab and in workerd, a static build, whole runs, and WebKit
pnpm --filter notes test             # 500 tests
pnpm --filter notes test:screenshots # with 1000 screenshots, in Docker
pnpm check
pnpm publish                         # not npm, which leaves out `publishConfig`
```

Playwright has no WebKit for every Linux. Without it, run one in Docker, and `pnpm test` with `WEBKIT_SERVER=ws://127.0.0.1:3000/`:

```sh
docker run --rm --init --network host mcr.microsoft.com/playwright:v1.66.0-noble \
  npx -y playwright@1.66.0 run-server --port 3000 --host 127.0.0.1
```

## Thanks

The core started as that of [`@kasperpeulen/vitest-plugin-rsc`](https://www.npmjs.com/package/@kasperpeulen/vitest-plugin-rsc), which does this for React Server Components. The locators come from [`@kasperpeulen/dom-locators`](https://www.npmjs.com/package/@kasperpeulen/dom-locators), which has code of [Playwright](https://github.com/microsoft/playwright). The code around a page started as that of its plugin for Next.js.

[MIT](LICENSE)
