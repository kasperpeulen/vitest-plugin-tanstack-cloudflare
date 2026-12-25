import { createFileRoute } from "@tanstack/react-router";
import { Box } from "../box.tsx";

export const Route = createFileRoute("/styled")({
  component: () => (
    <main>
      <h1>Styled</h1>
      <Box />
      <img src="/api/photo?of=image" alt="A photo" />
    </main>
  ),
});
