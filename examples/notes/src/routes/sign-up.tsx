import { createFileRoute, redirect } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useActionState } from "react";
import { Field } from "#components/field.tsx";
import { signUp } from "#lib/account.functions.ts";
import { emptyForm, type FormState } from "#lib/validation.ts";

export const Route = createFileRoute("/sign-up")({
  beforeLoad: ({ context }) => {
    if (context.user) throw redirect({ to: "/notes" });
  },
  component: SignUpPage,
});

function SignUpPage() {
  const submit = useServerFn(signUp);
  const [{ values, errors }, action, pending] = useActionState(
    async (state: FormState, data: FormData) => (await submit({ data })) ?? state,
    emptyForm,
  );
  return (
    <>
      <h1>Create an account</h1>
      <form action={action}>
        <Field label="Name" name="name" defaultValue={values.name} error={errors.name} />
        <Field label="Email" name="email" defaultValue={values.email} error={errors.email} />
        <Field label="Password" name="password" type="password" error={errors.password} />
        <button type="submit" disabled={pending}>
          Create account
        </button>
      </form>
    </>
  );
}
