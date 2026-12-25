import { createFileRoute, redirect } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useActionState } from "react";
import { Field } from "#components/field.tsx";
import { signIn } from "#lib/account.functions.ts";
import { emptyForm, type FormState } from "#lib/validation.ts";

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search): { "signed-out"?: 1 } =>
    search["signed-out"] ? { "signed-out": 1 } : {},
  beforeLoad: ({ context }) => {
    if (context.user) throw redirect({ to: "/notes" });
  },
  component: SignInPage,
});

function SignInPage() {
  const search = Route.useSearch();
  const submit = useServerFn(signIn);
  const [state, action, pending] = useActionState(
    async (state: FormState, data: FormData) => (await submit({ data })) ?? state,
    emptyForm,
  );
  return (
    <>
      <h1>Sign in</h1>
      {search["signed-out"] && <p>You are signed out.</p>}
      <form action={action}>
        {state.errors.form && <output>{state.errors.form}</output>}
        <Field label="Email" name="email" defaultValue={state.values.email} />
        <Field label="Password" name="password" type="password" />
        <button type="submit" disabled={pending}>
          Sign in
        </button>
      </form>
    </>
  );
}
