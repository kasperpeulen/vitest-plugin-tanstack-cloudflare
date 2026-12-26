import "vitest-plugin-tanstack-cloudflare/standalone";
import { cleanup, renderServer } from "vitest-plugin-tanstack-cloudflare/test";
// The app has this one too, on its page /styled.
import "./src/box.css";
import badge from "./src/badge.module.css";

// A page that shows a component by itself, with the CSS that it imports for it,
// and then a page of the app in the same document.

/** Adds an element with that CSS to what the document shows. */
function show(): { width: string; height: string } {
  const element = document.body.appendChild(document.createElement("i"));
  element.style.display = "block";
  element.className = `box ${badge.badge}`;
  const { width, height } = getComputedStyle(element);
  element.remove();
  return { width, height };
}

const open = (url: string) => renderServer({ url }).then(() => {});
Object.assign(globalThis, { component: { show, open, close: cleanup } });
