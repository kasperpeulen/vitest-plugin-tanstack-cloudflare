import type {
  R2Conditional,
  R2GetOptions,
  R2HTTPMetadata,
  R2ListOptions,
  R2PutOptions,
  R2Range,
} from "@cloudflare/workers-types";
import { md5 } from "./md5.ts";

// R2's API over a Map in the page.

type Stored = {
  key: string;
  bytes: Uint8Array<ArrayBuffer>;
  version: string;
  etag: string;
  uploaded: Date;
  httpMetadata: R2HTTPMetadata;
  customMetadata: Record<string, string>;
};

const metadataHeaders = {
  contentType: "content-type",
  contentLanguage: "content-language",
  contentDisposition: "content-disposition",
  contentEncoding: "content-encoding",
  cacheControl: "cache-control",
} as const;

export class R2Object {
  readonly key: string;
  readonly version: string;
  readonly size: number;
  readonly etag: string;
  readonly httpEtag: string;
  readonly uploaded: Date;
  readonly httpMetadata: R2HTTPMetadata;
  readonly customMetadata: Record<string, string>;
  readonly storageClass = "Standard";
  readonly range?: R2Range;

  constructor(stored: Stored, range?: R2Range) {
    this.key = stored.key;
    this.version = stored.version;
    this.size = stored.bytes.length;
    this.etag = stored.etag;
    this.httpEtag = `"${stored.etag}"`;
    this.uploaded = stored.uploaded;
    this.httpMetadata = { ...stored.httpMetadata };
    this.customMetadata = { ...stored.customMetadata };
    if (range) this.range = range;
  }

  writeHttpMetadata(headers: Headers): void {
    for (const [name, header] of Object.entries(metadataHeaders)) {
      const value = this.httpMetadata[name as keyof typeof metadataHeaders];
      if (value !== undefined) headers.set(header, value);
    }
    const { cacheExpiry } = this.httpMetadata;
    if (cacheExpiry) headers.set("expires", cacheExpiry.toUTCString());
  }
}

export class R2ObjectBody extends R2Object {
  readonly #response: Response;

  constructor(stored: Stored, range?: R2Range) {
    super(stored, range);
    const { offset = 0, length } = (range ?? {}) as { offset?: number; length?: number };
    const end = length === undefined ? undefined : offset + length;
    this.#response = new Response(range ? stored.bytes.slice(offset, end) : stored.bytes);
  }

  get body(): ReadableStream {
    return this.#response.body!;
  }
  get bodyUsed(): boolean {
    return this.#response.bodyUsed;
  }
  arrayBuffer() {
    return this.#response.arrayBuffer();
  }
  bytes() {
    return this.#response.bytes();
  }
  text() {
    return this.#response.text();
  }
  json() {
    return this.#response.json();
  }
  async blob() {
    const type = this.httpMetadata.contentType;
    return new Blob([await this.arrayBuffer()], type ? { type } : {});
  }
}

export class R2Bucket {
  #objects = new Map<string, Stored>();
  #uploads = new Map<string, R2MultipartUpload>();

  /** For the plugin: every test starts with an empty bucket. */
  reset(): void {
    this.#objects.clear();
    this.#uploads.clear();
  }

  async head(key: string): Promise<R2Object | null> {
    const stored = this.#objects.get(key);
    return stored ? new R2Object(stored) : null;
  }

  async get(key: string, options: R2GetOptions = {}): Promise<R2ObjectBody | R2Object | null> {
    const stored = this.#objects.get(key);
    if (!stored) return null;
    if (!matches(stored, options.onlyIf as R2Conditional | Headers)) return new R2Object(stored);
    return new R2ObjectBody(stored, toRange(options.range as R2Range | Headers, stored));
  }

  async put(key: string, value: unknown, options: R2PutOptions = {}): Promise<R2Object | null> {
    const bytes = await toBytes(value);
    const conditional = options.onlyIf as R2Conditional | Headers | undefined;
    if (conditional && !matches(this.#objects.get(key), conditional)) return null;
    return this.store(key, bytes, md5(bytes).toHex(), options);
  }

  /** For a multipart upload, which has an etag of its own. */
  store(key: string, bytes: Uint8Array<ArrayBuffer>, etag: string, options: R2PutOptions) {
    const stored: Stored = {
      key,
      bytes,
      etag,
      version: crypto.randomUUID().replaceAll("-", ""),
      uploaded: new Date(),
      httpMetadata: toHttpMetadata(options.httpMetadata as R2HTTPMetadata | Headers),
      customMetadata: { ...options.customMetadata },
    };
    this.#objects.set(key, stored);
    return new R2Object(stored);
  }

  async delete(keys: string | string[]): Promise<void> {
    for (const key of [keys].flat()) this.#objects.delete(key);
  }

  async list(options: R2ListOptions = {}) {
    const { prefix = "", delimiter, include = [] } = options;
    const limit = options.limit !== undefined && options.limit >= 0 ? options.limit : 1000;
    if (limit === 0 || limit > 1000) {
      throw new Error("list: MaxKeys params must be positive integer <= 1000. (10022)");
    }
    const after = options.cursor ? fromCursor(options.cursor) : options.startAfter;
    const objects: R2Object[] = [];
    const delimitedPrefixes = new Set<string>();
    let last: string | undefined;
    let truncated = false;
    for (const key of [...this.#objects.keys()].sort()) {
      if (!key.startsWith(prefix) || (after !== undefined && key <= after)) continue;
      const end = delimiter ? key.indexOf(delimiter, prefix.length) : -1;
      const group = end === -1 ? undefined : key.slice(0, end + delimiter!.length);
      if (group && delimitedPrefixes.has(group)) {
        last = key;
        continue;
      }
      if (objects.length + delimitedPrefixes.size === limit) {
        truncated = true;
        break;
      }
      last = key;
      if (group) delimitedPrefixes.add(group);
      else {
        const stored = this.#objects.get(key)!;
        const has = (name: "httpMetadata" | "customMetadata") => include.includes(name);
        objects.push(
          new R2Object({
            ...stored,
            httpMetadata: has("httpMetadata") ? stored.httpMetadata : {},
            customMetadata: has("customMetadata") ? stored.customMetadata : {},
          }),
        );
      }
    }
    return {
      objects,
      truncated,
      ...(truncated && { cursor: toCursor(last!) }),
      delimitedPrefixes: [...delimitedPrefixes],
    };
  }

  async createMultipartUpload(key: string, options: R2PutOptions = {}) {
    const upload = new R2MultipartUpload(this, key, crypto.randomUUID(), options);
    this.#uploads.set(upload.uploadId, upload);
    return upload;
  }

  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload {
    const upload = this.#uploads.get(uploadId);
    return upload?.key === key ? upload : new R2MultipartUpload(this, key, uploadId, undefined);
  }
}

const toCursor = (key: string) => new TextEncoder().encode(key).toBase64();
const fromCursor = (cursor: string) => new TextDecoder().decode(Uint8Array.fromBase64(cursor));

/** The least that a part has, but for the last one. */
const minimumPart = 5 * 1024 * 1024;

class R2MultipartUpload {
  readonly key: string;
  readonly uploadId: string;
  readonly #bucket: R2Bucket;
  #options: R2PutOptions | undefined;
  #parts = new Map<number, { etag: string; bytes: Uint8Array<ArrayBuffer> }>();

  constructor(bucket: R2Bucket, key: string, uploadId: string, options: R2PutOptions | undefined) {
    this.#bucket = bucket;
    this.key = key;
    this.uploadId = uploadId;
    this.#options = options;
  }

  #open(action: string): R2PutOptions {
    if (this.#options) return this.#options;
    throw new Error(`${action}: The specified multipart upload does not exist. (10024)`);
  }

  async uploadPart(partNumber: number, value: unknown) {
    if (partNumber < 1 || partNumber > 10_000) {
      throw new TypeError(
        `Part number must be between 1 and 10000 (inclusive). Actual value was: ${partNumber}`,
      );
    }
    this.#open("uploadPart");
    const bytes = await toBytes(value);
    const etag = md5(bytes).toHex();
    this.#parts.set(partNumber, { etag, bytes });
    return { partNumber, etag };
  }

  async complete(uploaded: { partNumber: number; etag: string }[]) {
    const options = this.#open("completeMultipartUpload");
    const parts = uploaded.map(({ partNumber, etag }) => {
      const part = this.#parts.get(partNumber);
      if (part?.etag === etag) return part.bytes;
      throw new Error(
        "completeMultipartUpload: One or more of the specified parts could not be found. (10025)",
      );
    });
    if (new Set(uploaded.map(({ partNumber }) => partNumber)).size < uploaded.length) {
      throw new Error(
        "completeMultipartUpload: We encountered an internal error. Please try again. (10001)",
      );
    }
    // All of one size, but for the last, which can be smaller.
    const sizes = parts.map(({ length }) => length);
    if (sizes.slice(0, -1).some((size) => size < minimumPart)) {
      throw new Error(
        "completeMultipartUpload: Your proposed upload is smaller than the minimum allowed object size. (10011)",
      );
    }
    if (sizes.some((size, i) => size > sizes[0]! || (size < sizes[0]! && i < sizes.length - 1))) {
      throw new Error(
        "completeMultipartUpload: There was a problem with the multipart upload. (10048)",
      );
    }
    this.#options = undefined;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    const digests = uploaded.map(({ etag }) => etag.match(/../g)!.map((hex) => parseInt(hex, 16)));
    const etag = `${md5(new Uint8Array(digests.flat())).toHex()}-${parts.length}`;
    return this.#bucket.store(this.key, bytes, etag, options);
  }

  async abort(): Promise<void> {
    this.#options = undefined;
    this.#parts.clear();
  }
}

async function toBytes(value: unknown): Promise<Uint8Array<ArrayBuffer>> {
  if (value === null) return new Uint8Array();
  return new Uint8Array(await new Response(value as BodyInit).arrayBuffer());
}

function toHttpMetadata(metadata: R2HTTPMetadata | Headers | undefined): R2HTTPMetadata {
  if (!(metadata instanceof Headers)) return { ...metadata };
  return Object.fromEntries(
    Object.entries(metadataHeaders).flatMap(([name, header]) => {
      const value = metadata.get(header);
      return value === null ? [] : [[name, value]];
    }),
  );
}

function toRange(range: R2Range | Headers | undefined, { bytes }: Stored): R2Range | undefined {
  if (!range) return undefined;
  const size = bytes.length;
  if (range instanceof Headers) {
    const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(range.get("range") ?? "") ?? [];
    if (!first && !last) return undefined;
    if (!first) return toRange({ suffix: Number(last) }, { bytes } as Stored);
    const offset = Number(first);
    if (offset >= size) return undefined;
    const end = last ? Math.min(Number(last), size - 1) : size - 1;
    return { offset, length: end - offset + 1 };
  }
  if ("suffix" in range) {
    const length = Math.min(range.suffix, size);
    return { offset: size - length, length };
  }
  const offset = range.offset ?? 0;
  if (offset > size) {
    throw new Error("get: The requested range is not satisfiable (10039)");
  }
  return { offset, length: Math.min(range.length ?? Infinity, size - offset) };
}

function matches(stored: Stored | undefined, conditional?: R2Conditional | Headers): boolean {
  if (!conditional) return true;
  if (conditional instanceof Headers) {
    const etag = (name: string) => conditional.get(name)?.replace(/^(W\/)?"(.*)"$/, "$2");
    const date = (name: string) =>
      conditional.has(name) ? new Date(conditional.get(name)!) : undefined;
    return matches(stored, {
      etagMatches: etag("if-match"),
      etagDoesNotMatch: etag("if-none-match"),
      uploadedBefore: date("if-unmodified-since"),
      uploadedAfter: date("if-modified-since"),
    } as R2Conditional);
  }
  const { etagMatches, etagDoesNotMatch, uploadedBefore, uploadedAfter } = conditional;
  const is = (etag: string) => !!stored && (etag === "*" || etag === stored.etag);
  if (etagMatches !== undefined && !is(etagMatches)) return false;
  if (etagDoesNotMatch !== undefined && is(etagDoesNotMatch)) return false;
  if (uploadedBefore && !(stored && stored.uploaded < uploadedBefore)) return false;
  if (uploadedAfter && !(stored && stored.uploaded > uploadedAfter)) return false;
  return true;
}
