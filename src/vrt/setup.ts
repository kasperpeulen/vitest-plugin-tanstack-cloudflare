import { afterEach, expect } from "vitest";
import { commands, page } from "vitest/browser";
import { forgetEveryBitmap } from "../page/answered-elements.ts";
import { registry } from "../page/registry.ts";
import { loadLazyImages, waitForAssets } from "./assets.ts";
import { loadFonts } from "./fonts.ts";
import { mobile, viewports } from "./viewports.ts";

// Compares the page that a test leaves open with its screenshots, before the
// plugin closes it. A test asserts the state it leaves the page in: this only
// waits for what an assertion does not cover, what is still loading. After
// .storybook/vitest.setup.ts of mealdrop-lfs.

declare module "vitest/browser" {
  interface BrowserCommands {
    parkPointer: () => Promise<void>;
  }
}

const style = document.createElement("style");
style.textContent = `
  *, *::before, *::after {
    animation: none !important;
    caret-color: transparent !important;
    scroll-behavior: auto !important;
    transition-property: none !important;
  }
`;
document.head.append(style);

forgetEveryBitmap();
registry.loadFonts = loadFonts;

// A test's own timers and frames may be fake.
const requestFrame = window.requestAnimationFrame.bind(window);

// A task after every one that the page has queued: React schedules its work
// with the same tasks.
function afterQueuedTasks(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(undefined);
  });
}

// Where the pointer rests: an invisible pixel in the corner of Vitest's own
// page, over the frame of the tests, so it hovers nothing of the app. Only a
// test that moved the pointer costs a move back.
const parkId = "tanstack-cloudflare-parked-pointer";

async function parkPointer(): Promise<void> {
  const top = window.top!.document;
  let target = top.getElementById(parkId);
  if (!target) {
    target = top.createElement("div");
    target.id = parkId;
    target.style.cssText =
      "position:fixed;inset:0 auto auto 0;width:1px;height:1px;z-index:2147483647";
    top.documentElement.append(target);
  }
  if (target.matches(":hover")) return;
  await commands.parkPointer();
  await afterQueuedTasks();
}

// The page reacts to a new size in the next rendering step, and React in the
// tasks after it. Twice: the ResizeObservers of that step come after its
// frame's callbacks.
async function afterRenderingStep(): Promise<void> {
  await new Promise((resolve) => requestFrame(resolve));
  await afterQueuedTasks();
  await afterQueuedTasks();
}

// Those that a script started, which the CSS above does not reach.
function endAnimations(): void {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().endTime === Infinity) animation.cancel();
    else animation.finish();
  }
}

// The height of the page at the height of the viewport, the larger of the two.
// A part that fits in the viewport needs no more: a dialog can be as high as
// the viewport, and would else depend on how long the page behind it is. The
// page does not scroll to one further down: what sticks to the top would cover it.
function measureHeight(frame: HTMLElement, height: number): number {
  frame.style.height = `${height}px`;
  const findPart = registry.screenshotOf;
  if (findPart && findPart().getBoundingClientRect().bottom <= height) return height;
  return Math.max(height, document.documentElement.scrollHeight, document.body.scrollHeight);
}

// The viewport as tall as the page, so the capture shows all of it. Right
// after a resize Chromium can capture the size before it, so the page gets
// its full height before the rendering step. What loads or renders in that
// step can change the height once more.
async function sizeViewport({ width, height }: typeof mobile): Promise<void> {
  const frame = window.frameElement as HTMLElement;
  const frameStyle = frame.style.cssText;
  const resized = window.innerWidth !== width;
  let shown = resized ? 0 : window.innerHeight;
  try {
    frame.style.width = `${width}px`;
    await loadLazyImages();
    let full = measureHeight(frame, height);
    for (let count = 0; count < 3; count++) {
      frame.style.height = `${full}px`;
      if (shown !== full) {
        await page.viewport(width, full);
        await afterRenderingStep();
        shown = full;
      }
      endAnimations();
      // After the first time only the height is new.
      await waitForAssets(resized && count === 0);
      const now = measureHeight(frame, height);
      frame.style.height = `${full}px`;
      if (now === full) return;
      full = now;
    }
  } finally {
    frame.style.cssText = frameStyle;
  }
}

async function compare(name: string): Promise<void> {
  if (!registry.screenshotOf) {
    await expect.soft(page).toMatchScreenshot(name);
    return;
  }
  const part = registry.screenshotOf();
  // On a whole pixel. What is above it can end halfway one, and a change there
  // would then change how the part is drawn, and its size.
  const { top } = part.getBoundingClientRect();
  const root = document.documentElement;
  const { marginTop } = root.style;
  const margin = Number.parseFloat(getComputedStyle(root).marginTop);
  root.style.marginTop = `${margin + Math.floor(top) - top}px`;
  try {
    await expect.soft(part).toMatchScreenshot(name);
  } finally {
    root.style.marginTop = marginTop;
  }
}

function fullName(task: { name: string; suite?: { name: string } }): string {
  return task.suite?.name ? `${fullName(task.suite)} ${task.name}` : task.name;
}

afterEach(async ({ task }) => {
  // A failed test leaves no state worth a reference, and others no page.
  if (task.result?.state === "fail" || !registry.page) return;
  await parkPointer();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  window.scrollTo(0, 0);
  try {
    for (const viewport of viewports) {
      await sizeViewport(viewport);
      await compare(`${fullName(task)} ${viewport.name}`);
    }
  } finally {
    await page.viewport(mobile.width, mobile.height);
  }
});
