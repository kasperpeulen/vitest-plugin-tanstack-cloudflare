import { createFileRoute, Link, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  beforeLoad: ({ context }) => {
    if (context.user) throw redirect({ to: "/notes" });
  },
  component: () => (
    <>
      <h1>Notes</h1>
      <p>Write down what matters, find it again.</p>
      <Link to="/sign-up">Create an account</Link>
    </>
  ),
});
