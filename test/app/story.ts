import "vitest-plugin-tanstack-cloudflare/standalone";
import { env } from "cloudflare:workers";
import {
  cleanup,
  handleRequest,
  newBrowserContext,
  renderServer,
} from "vitest-plugin-tanstack-cloudflare/test";

// A page that runs the app without Vitest, as a story of Turbobook does:
// `story.html?url=/people&width=30`. Of a static build: see ../static.

/** A second of silence. */
function wav(): Uint8Array<ArrayBuffer> {
  const rate = 8000;
  const view = new DataView(new ArrayBuffer(44 + rate).slice(0));
  const text = (at: number, value: string) =>
    [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + rate, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, rate, true);
  for (let at = 44; at < view.byteLength; at++) view.setUint8(at, 128);
  return new Uint8Array(view.buffer);
}

async function open(url: string, width: string) {
  await cleanup();
  await newBrowserContext();
  await env.DB.prepare("insert into people (name) values ('Ada')").run();
  const photo = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"/>`;
  const httpMetadata = { contentType: "image/svg+xml", cacheControl: "max-age=3600" };
  await env.MEDIA.put("photo", photo, { httpMetadata });
  await env.MEDIA.put("silence.wav", wav(), { httpMetadata: { contentType: "audio/wav" } });
  const { response } = await renderServer({ url });
  return response!.text();
}

const { searchParams } = new URL(location.href);
const opened = open(searchParams.get("url") ?? "/", searchParams.get("width") ?? "20");
Object.assign(globalThis, { story: { opened, open, handleRequest } });
