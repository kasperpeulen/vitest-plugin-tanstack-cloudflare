import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useActionState } from "react";
import { Field } from "#components/field.tsx";
import { updateName } from "#lib/account.functions.ts";
import { getProfile } from "#lib/notes.functions.ts";
import { emptyForm, type FormState } from "#lib/validation.ts";

export const Route = createFileRoute("/profile")({
  validateSearch: ({ saved }): { saved?: 1 } => (saved ? { saved: 1 } : {}),
  loader: () => getProfile(),
  component: ProfilePage,
});

function ProfilePage() {
  const { user, total } = Route.useLoaderData();
  const { saved } = Route.useSearch();
  return (
    <>
      {saved && <output>Name saved.</output>}
      <h1>Profile</h1>
      <p>Email: {user.email}</p>
      <p>You have {total === 1 ? "1 note" : `${total} notes`}.</p>
      <NameForm name={user.name} />
    </>
  );
}

function NameForm({ name }: { name: string }) {
  const submit = useServerFn(updateName);
  const [{ values, errors }, action, pending] = useActionState(
    async (state: FormState, data: FormData) => (await submit({ data })) ?? state,
    { ...emptyForm, values: { name } },
  );
  return (
    <form action={action}>
      <Field
        key={values.name}
        label="Name"
        name="name"
        defaultValue={values.name}
        error={errors.name}
      />
      <button type="submit" disabled={pending}>
        Save name
      </button>
    </form>
  );
}
