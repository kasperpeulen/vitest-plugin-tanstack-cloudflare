import { createFileRoute } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";
import "../imported-font.css";
import linked from "../linked-font.css?url";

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
  validateSearch: ({ font, weight }) => ({
    font: String(font ?? "Linked"),
    weight: Number(weight ?? 400),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => deps,
  head: ({ loaderData }) => ({
    links: loaderData?.font === "Linked" ? [{ rel: "stylesheet", href: linked }] : [],
  }),
  component: () => <Measured {...Route.useLoaderData()} />,
});
