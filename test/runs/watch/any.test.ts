import { expect, test } from "vitest";
import { handleRequest } from "vitest-plugin-tanstack-cloudflare/test";

test.each(["api/headers"])("answers /%s", async (path) => {
  expect((await handleRequest(new URL(path, location.origin).pathname)).status).toBe(200);
});
