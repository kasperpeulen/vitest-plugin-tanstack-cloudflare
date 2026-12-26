import { cleanup, renderServer } from "vitest-plugin-tanstack-cloudflare/test";
import { expect, test } from "vitest";
import badge from "../app/src/badge.module.css";

const heightOfBadge = () => {
  const element = document.body.appendChild(document.createElement("div"));
  element.className = badge.badge!;
  const { height } = element.getBoundingClientRect();
  element.remove();
  return height;
};

test("has the CSS that a test imports itself, except in the app", async () => {
  expect(heightOfBadge()).toBe(45);
  await renderServer({ url: "/" });
  expect(heightOfBadge()).toBe(0);
  await cleanup();
  expect(heightOfBadge()).toBe(45);
});
