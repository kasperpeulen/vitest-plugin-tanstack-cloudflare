import { createFileRoute } from "@tanstack/react-router";
import { title } from "../../title.ts";

export const Route = createFileRoute("/")({ component: () => <h1>{title}</h1> });
