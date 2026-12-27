// @ts-expect-error: its types are of a Worker, and those here of a browser.
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

test("lists the people", async () => {
  await env.DB.prepare("insert into people (name) values ('Ada')").run();
  await renderServer({ url: "/people" });
  await expect.element(page.getByRole("heading")).toHaveTextContent("People");
  expect(page.getByRole("listitem").elements()).toHaveLength(1);
});
