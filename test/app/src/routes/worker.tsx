import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import workerUrl from "../shout-worker.ts?worker&url";

export const Route = createFileRoute("/worker")({ component: Shout });

function Shout() {
  const [answer, setAnswer] = useState("");
  useEffect(() => {
    const worker = new Worker(workerUrl, { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<string>) => setAnswer(data);
    worker.postMessage("hello");
    return () => worker.terminate();
  }, []);
  return <output>{answer}</output>;
}
