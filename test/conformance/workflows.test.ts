import { env } from "cloudflare:workers";
import { expect, test } from "vitest";

const log = async (id: string) =>
  (await (await env.MEDIA.get(`log/${id}`))?.text())?.split("\n") ?? [];
const settled = async (instance: WorkflowInstance) => {
  await expect
    .poll(async () => (await instance.status()).status, { timeout: 10_000 })
    .toMatch(/complete|errored/);
  return instance.status();
};

test("runs its steps", async () => {
  const instance = await env.ORDER.create({ id: "plain", params: {} });
  expect(instance.id).toBe("plain");
  expect(await settled(instance)).toMatchObject({
    status: "complete",
    output: { id: 7, attempts: 1 },
  });
  expect(await log("plain")).toEqual(["reserve", "charge 1"]);
});

test("tries a step again", async () => {
  const instance = await env.ORDER.create({ id: "again", params: { tries: 2 } });
  expect((await settled(instance)).output).toEqual({ id: 7, attempts: 3 });
});

test("rolls back in reverse, the step that failed too", async () => {
  const instance = await env.ORDER.create({ id: "declined", params: { failAt: "charge" } });
  expect(await settled(instance)).toMatchObject({
    status: "errored",
    output: null,
    error: { name: "WorkflowFatalError", message: expect.stringContaining("NonRetryableError") },
  });
  expect(await log("declined")).toEqual([
    "reserve",
    "charge 1",
    "refund undefined",
    "release 7: NonRetryableError: card declined",
  ]);
});

test("gives up after the retries of a step", async () => {
  const instance = await env.ORDER.create({ id: "tired", params: { tries: 9 } });
  expect(await settled(instance)).toMatchObject({
    status: "errored",
    error: { name: "Error", message: "try again" },
  });
  expect((await log("tired")).filter((line) => line.startsWith("charge"))).toHaveLength(3);
});

test("waits for an event", async () => {
  const instance = await env.ORDER.create({ id: "waits", params: { wait: true } });
  await expect.poll(() => log("waits"), { timeout: 5000 }).toContain("charge 1");
  await instance.sendEvent({ type: "paid", payload: { by: "ada" } });
  expect((await settled(instance)).output).toMatchObject({ by: "ada" });
  expect(await log("waits")).toContain("ship");
});

test("does nothing more once it is terminated", async () => {
  const instance = await env.ORDER.create({ id: "ended", params: { wait: true } });
  await expect.poll(() => log("ended"), { timeout: 5000 }).toContain("charge 1");
  await instance.terminate();
  await instance.sendEvent({ type: "paid", payload: { by: "ada" } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await instance.status()).toMatchObject({ status: "terminated" });
  expect(await log("ended")).not.toContain("ship");
  await expect(instance.terminate()).rejects.toThrow("instance.cannot_terminate");
});

test("knows its instances by id", async () => {
  await settled(await env.ORDER.create({ id: "one", params: {} }));
  expect((await env.ORDER.get("one")).id).toBe("one");
  await expect(env.ORDER.get("two")).rejects.toThrow("instance.not_found");
  await expect(env.ORDER.create({ id: "one" })).rejects.toThrow(/already.exists/);
});
