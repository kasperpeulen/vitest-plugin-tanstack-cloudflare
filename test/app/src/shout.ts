/** Of what a compiler for a server changes: an `await`, a `typeof` and a request. */
export async function shout(text: string): Promise<string> {
  const response = await fetch(`data:text/plain,${text}`);
  const { headers } = new Request("https://example.com", { headers: { "x-end": "!" } });
  return `${(await response.text()).toUpperCase()}${headers.get("x-end")} ${typeof WebSocket}`;
}
