import { env } from "cloudflare:workers";
import { expect, test } from "vitest";

const bucket = env.MEDIA;

test("stores and reads an object with its metadata", async () => {
  const put = await bucket.put("a/photo.txt", "hello", {
    httpMetadata: { contentType: "text/plain", cacheControl: "max-age=60" },
    customMetadata: { by: "ada" },
  });
  expect(put).toMatchObject({ key: "a/photo.txt", size: 5, customMetadata: { by: "ada" } });
  expect(put.etag).toBe("5d41402abc4b2a76b9719d911017c592");
  expect(put.httpEtag).toBe(`"${put.etag}"`);

  const object = (await bucket.get("a/photo.txt"))!;
  expect(object.httpMetadata).toMatchObject({ contentType: "text/plain" });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  expect([...headers]).toEqual([
    ["cache-control", "max-age=60"],
    ["content-type", "text/plain"],
  ]);
  expect(await object.text()).toBe("hello");
  expect(object.bodyUsed).toBe(true);
});

test("has no object that is not there", async () => {
  expect(await bucket.get("nothing")).toBe(null);
  expect(await bucket.head("nothing")).toBe(null);
  await bucket.delete("nothing");
});

test("reads a range", async () => {
  await bucket.put("range", "0123456789");
  const read = async (range: R2Range) => (await bucket.get("range", { range }))!;
  const middle = await read({ offset: 2, length: 3 });
  expect(await middle.text()).toBe("234");
  expect(middle.size).toBe(10);
  expect(middle.range).toEqual({ offset: 2, length: 3 });
  expect(await (await read({ suffix: 2 })).text()).toBe("89");
  expect(await (await read({ offset: 8 })).text()).toBe("89");
});

test("answers a condition that does not hold without a body", async () => {
  const { etag } = (await bucket.put("cached", "x"))!;
  const same = await bucket.get("cached", { onlyIf: { etagDoesNotMatch: etag } });
  expect(same).toMatchObject({ key: "cached" });
  expect("body" in same!).toBe(false);
  const other = await bucket.get("cached", { onlyIf: { etagMatches: etag } });
  expect("body" in other!).toBe(true);
  expect(await bucket.put("cached", "y", { onlyIf: { etagMatches: "other" } })).toBe(null);
});

test("lists by prefix, page by page, and by directory", async () => {
  for (const key of ["b/2", "a", "b/1", "c/x/1"]) await bucket.put(key, key);
  const all = await bucket.list();
  expect(all.objects.map(({ key }) => key)).toEqual(["a", "b/1", "b/2", "c/x/1"]);
  expect(all.truncated).toBe(false);

  const first = await bucket.list({ limit: 3 });
  expect(first.truncated).toBe(true);
  const rest = await bucket.list({ cursor: first.truncated ? first.cursor : "" });
  expect(rest.objects.map(({ key }) => key)).toEqual(["c/x/1"]);

  for (const key of ["漢", "漢字"]) await bucket.put(key, key);
  const han = await bucket.list({ prefix: "漢", limit: 1 });
  const more = await bucket.list({ prefix: "漢", cursor: han.truncated ? han.cursor : "" });
  expect(more.objects.map(({ key }) => key)).toEqual(["漢字"]);
  await bucket.delete(["漢", "漢字"]);

  const top = await bucket.list({ delimiter: "/" });
  expect(top.objects.map(({ key }) => key)).toEqual(["a"]);
  expect(top.delimitedPrefixes).toEqual(["b/", "c/"]);
});

test("deletes several at once", async () => {
  await bucket.put("a", "1");
  await bucket.put("b", "2");
  await bucket.delete(["a", "b"]);
  expect((await bucket.list()).objects).toEqual([]);
});

test("puts parts together", async () => {
  const upload = await bucket.createMultipartUpload("big");
  const large = new Uint8Array(5 * 1024 * 1024).fill(97);
  const one = await upload.uploadPart(1, large);
  const two = await bucket.resumeMultipartUpload("big", upload.uploadId).uploadPart(2, "end");
  const object = await upload.complete([one, two]);
  expect(object.size).toBe(large.length + 3);
  expect(await (await bucket.get("big", { range: { suffix: 4 } }))!.text()).toBe("aend");
});

test("refuses parts that R2 does not take", async () => {
  const complete = async (sizes: number[], order = sizes.map((_, i) => i)) => {
    const upload = await bucket.createMultipartUpload("parts");
    const parts: R2UploadedPart[] = [];
    for (const [i, size] of sizes.entries()) {
      parts.push(await upload.uploadPart(i + 1, new Uint8Array(size)));
    }
    return upload.complete(order.map((i) => parts[i]!));
  };
  const least = 5 * 1024 * 1024;
  await expect(complete([1, 1])).rejects.toThrow("(10011)");
  await expect(complete([least, least + 1])).rejects.toThrow("(10048)");
  await expect(complete([least + 1, least, 1])).rejects.toThrow("(10048)");
  await expect(complete([least, 1], [0, 0])).rejects.toThrow("(10001)");
  const { uploadId } = await bucket.createMultipartUpload("one");
  const other = bucket.resumeMultipartUpload("other", uploadId);
  await expect(other.uploadPart(1, "a")).rejects.toThrow("(10024)");
  // Many megabytes, which take WebKit most of 15 seconds.
}, 30_000);

test("refuses a limit that R2 does not take", async () => {
  for (const limit of [0, 1001]) await expect(bucket.list({ limit })).rejects.toThrow("(10022)");
});
