import { createFileRoute } from "@tanstack/react-router";
import { Box } from "../box.tsx";

const loaded = new Date();

export const Route = createFileRoute("/styled")({
  loader: () => ({ loaded, now: new Date() }),
  component: () => (
    <main>
      <time>{Route.useLoaderData().now.toISOString()}</time>
      <h1>Styled</h1>
      <Box />
      <img src="/api/photo?of=image" alt="A photo" />
    </main>
  ),
});
