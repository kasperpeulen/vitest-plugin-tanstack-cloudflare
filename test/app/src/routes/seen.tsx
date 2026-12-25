import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader, setCookie } from "@tanstack/react-start/server";

// What the server's code and the browser's see of where they run.
const see = () => ({
  window: typeof window,
  document: typeof document,
  ssr: import.meta.env.SSR,
  env: process.env.NODE_ENV,
});

const onServer = createServerFn().handler(async () => {
  await Promise.resolve();
  setCookie("seen", "yes", { httpOnly: true, path: "/" });
  return { ...see(), origin: getRequestHeader("cookie") ?? "no cookie" };
});

export const Route = createFileRoute("/seen")({
  loader: () => onServer(),
  component: function Seen() {
    const server = Route.useLoaderData();
    return (
      <pre onClick={(event) => (event.currentTarget.title = JSON.stringify(see()))}>
        {JSON.stringify(server)}
      </pre>
    );
  },
});
