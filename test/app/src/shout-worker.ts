import { shout } from "./shout.ts";

self.onmessage = async ({ data }: MessageEvent<string>) => self.postMessage(await shout(data));
