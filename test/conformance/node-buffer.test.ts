import { Buffer } from "node:buffer";
import { expect, test } from "vitest";

const encoder = new TextEncoder();
const indexOf = (text: string, part: string, start: number) =>
  Buffer.prototype.indexOf.call(encoder.encode(text), Buffer.from(part), start);

test("finds bytes in other bytes, from an index", () => {
  expect(indexOf("</scr</script>", "cript>", 0)).toBe(8);
  expect(indexOf("*/ é */", "*/", 1)).toBe(6);
  expect(indexOf("*/ é */", "*/", 7)).toBe(-1);
});

test("does not find bytes that go on after the end", () => {
  expect(indexOf("</body></ht", "html>", 0)).toBe(-1);
  expect(indexOf("", "html>", 0)).toBe(-1);
});
