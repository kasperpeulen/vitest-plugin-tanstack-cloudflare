// The URLs that the Worker answered for elements like an `<img>`.
const answered = new Set<string>();

export const elementAnswered = (url: string): unknown => answered.add(url);

/**
 * Has the next page ask again for what the Worker answered. Chromium shows an
 * image again that this document has had, also one with `no-store`, until the
 * document asks for its URL as something else than an image.
 */
export function forgetElements(): void {
  for (const url of answered) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    document.head.append(link);
    link.remove();
  }
  answered.clear();
}
