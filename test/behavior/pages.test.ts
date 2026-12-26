import { expect, test } from "vitest";
import { cleanup, handleRequest, page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

const box = () => getComputedStyle(page.getByTestId("box").element()).width;
const json = async (url: string) => (await handleRequest(url)).json() as Promise<unknown>;

test("shows a page of the app, and goes to another without a page load", async () => {
  await renderServer({ url: "/" });
  await page.getByRole("link", { name: "Styled" }).click();
  await expect.element(page.getByRole("heading", { name: "Styled" })).toBeInTheDocument();
  expect(location.pathname).toBe("/styled");
});

test("runs the server's code as a Worker, and the browser's as a browser", async () => {
  await renderServer({ url: "/seen", headers: { cookie: "from=test" } });
  const pre = document.querySelector("pre")!;
  expect(JSON.parse(pre.textContent)).toEqual({
    window: "undefined",
    document: "undefined",
    ssr: true,
    env: "production",
    origin: "from=test",
  });
  pre.click();
  expect(JSON.parse(pre.title)).toEqual({
    window: "object",
    document: "object",
    ssr: false,
    env: "production",
  });
});

test("runs a Web Worker of the app, and what that imports", async () => {
  await renderServer({ url: "/worker" });
  await expect.element(page.getByText("HELLO! function")).toBeInTheDocument();
});

test("keeps an HttpOnly cookie from the page, and sends it to the server", async () => {
  await renderServer({ url: "/seen" });
  expect(document.cookie).toBe("");
  expect(await json("/api/headers")).toMatchObject({ cookie: "seen=yes" });
});

test("starts every test without cookies, storage or CSS of another", async () => {
  expect(document.cookie).toBe("");
  expect(await json("/api/headers")).not.toHaveProperty("cookie");
  localStorage.setItem("left", "behind");
  await cleanup();
  await renderServer({ url: "/" });
  expect(localStorage.length).toBe(0);
});

test.for([1, 2])("has the CSS that a component imports, visit %i", async () => {
  await renderServer({ url: "/styled" });
  await expect.poll(box).toBe("123px");
});

test("posts a form that no script handles, and shows the answer", async () => {
  await renderServer({ url: "/form" });
  await page.getByLabelText("Name").fill("Ada");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.element(page.getByRole("heading", { name: "Hello Ada" })).toBeInTheDocument();
  const { origin } = location;
  const text = `application/x-www-form-urlencoded, button, ${origin}`;
  await expect.element(page.getByText(text)).toBeInTheDocument();
  expect(location.pathname).toBe("/api/echo");
});

test("loads another page for a link, and follows redirects with their cookies", async () => {
  await renderServer({ url: "/form" });
  await page.getByRole("link", { name: "Hard link" }).click();
  await expect.element(page.getByRole("heading", { name: "Styled" })).toBeInTheDocument();
  await renderServer({ url: "/form", ssr: true });
  await page.getByRole("button", { name: "Leave" }).click();
  await expect.poll(() => location.search).toBe("?left");
  expect(document.cookie).toBe("a=1");
  expect(await json("/api/headers")).toMatchObject({ cookie: "a=1; b=2" });
});

// Twice at one URL, which a browser would not ask for again.
test.for([30, 60])("has the Worker answer an <img>, by the cookie width=%i", async (width) => {
  await renderServer({ url: "/", headers: { cookie: `width=${width}` } });
  const image = document.body.appendChild(new Image());
  image.src = "/api/photo";
  await expect.poll(() => image.naturalWidth).toBe(width);
  expect(document.cookie).toContain("photo=seen");
  await cleanup();
  expect(document.cookie).not.toContain("photo=seen");
});

const images = (path: string) =>
  Array.from({ length: 20 }, (_, i) => {
    const image = document.body.appendChild(new Image());
    image.src = `${path}?${i}`;
    return image;
  });

// A browser has six connections for them.
test("has the Worker answer more images at once than a browser has connections", async () => {
  await renderServer({ url: "/" });
  const all = images("/api/photo");
  await expect.poll(() => all.every(({ naturalWidth }) => naturalWidth === 20)).toBe(true);
});

test("leaves the Worker a connection for a module, while images wait for it", async () => {
  await renderServer({ url: "/" });
  const response = handleRequest("/api/lazy");
  const all = images("/api/photo");
  expect(await (await response).text()).toBe("lazy");
  await expect.poll(() => all.every(({ naturalWidth }) => naturalWidth === 20)).toBe(true);
});

test("asks again for an <img> on the next page", async () => {
  for (const width of [31, 61]) {
    await renderServer({ url: "/", headers: { cookie: `width=${width}` } });
    const image = document.body.appendChild(new Image());
    image.src = "/api/photo";
    await expect.poll(() => image.naturalWidth).toBe(width);
  }
});

test.for([1, 2])("has no cookies of an <img> that another test left, visit %i", async () => {
  await renderServer({ url: "/" });
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(document.cookie).toBe("");
  document.body.appendChild(new Image()).src = "/api/photo";
  await new Promise((resolve) => setTimeout(resolve));
});

test("leaves the router of a page behind, also when it navigates later", async () => {
  const { unmount } = await renderServer({ url: "/" });
  const { __TSR_ROUTER__: router } = window as unknown as {
    __TSR_ROUTER__: { navigate(to: { to: string }): Promise<void> };
  };
  await unmount();
  const { href } = location;
  // Never done, as nothing renders it.
  void router.navigate({ to: "/styled" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(location.href).toBe(href);
});

test("has no CSS that a browser would not have", async () => {
  await renderServer({ url: "/" });
  expect(getComputedStyle(document.body).margin).toBe("8px");
});

test("shows a file of public/ in an <img>, which the Worker does not have", async () => {
  await renderServer({ url: "/" });
  const image = document.body.appendChild(new Image());
  image.src = "/dot.svg";
  await expect.poll(() => image.naturalWidth).toBe(20);
});

test("has one copy of TanStack Router in the Worker: the bundle, and no file next to it", () => {
  const files = performance.getEntriesByType("resource").map(({ name }) => name);
  expect(files.filter((file) => /react-router/.test(file))).not.toEqual([]);
  const separate = /node_modules\/(@tanstack\/(react-router|router-core|history)|seroval)\/dist/;
  expect(files.filter((file) => separate.test(file))).toEqual([]);
});
