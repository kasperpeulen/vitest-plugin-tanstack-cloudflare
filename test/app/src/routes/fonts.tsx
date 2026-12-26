import { createFileRoute } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";
import "../imported-font.css";
import linked from "../linked-font.css?url";
import stuck from "../stuck-font.css?url";

/** Text that says how wide it was as React put it in the document. */
function Measured({ font, weight }: { font: string; weight: number }) {
  const text = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => setWidth(text.current!.getBoundingClientRect().width), []);
  return (
    <main>
      <span ref={text} style={{ font: `${weight} 10px "${font}", monospace` }}>
        ii
      </span>
      <output>{width}</output>
    </main>
  );
}

export const Route = createFileRoute("/fonts")({
  validateSearch: ({ font, weight, media, disabled }) => ({
    font: String(font ?? "Linked"),
    weight: Number(weight ?? 400),
    ...(media !== undefined && { media: String(media) }),
    ...(disabled !== undefined && { disabled: disabled === true }),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => deps,
  head: ({ loaderData: { font, media, disabled } = {} }) => ({
    links:
      font === "Imported"
        ? []
        : [{ rel: "stylesheet", href: font === "Stuck" ? stuck : linked, media, disabled }],
  }),
  component: () => <Measured {...Route.useLoaderData()} />,
});
