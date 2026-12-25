import { useServerFn } from "@tanstack/react-start";
import { useActionState, useState } from "react";
import { saveNote } from "#lib/notes.functions.ts";
import type { Note } from "#lib/schema.ts";
import { emptyForm, type FormState } from "#lib/validation.ts";
import { Field } from "./field.tsx";

/** The form of a new note, or of `note`, with a counter of the characters of its content. */
export function NoteForm({ note, submitLabel }: { note?: Note; submitLabel: string }) {
  const submit = useServerFn(saveNote);
  const [{ values, errors }, action, pending] = useActionState(
    async (state: FormState, data: FormData) => (await submit({ data })) ?? state,
    { ...emptyForm, values: note ? { title: note.title, content: note.content } : {} },
  );
  const [length, setLength] = useState((values.content ?? "").length);
  return (
    <form action={action}>
      {note && <input type="hidden" name="id" value={note.id} />}
      <Field
        key={`title-${values.title}`}
        label="Title"
        name="title"
        defaultValue={values.title}
        error={errors.title}
      />
      <p>
        <label htmlFor="content">Content</label>
        <textarea
          key={`content-${values.content}`}
          id="content"
          name="content"
          defaultValue={values.content}
          onChange={(event) => setLength(event.target.value.length)}
          aria-invalid={errors.content ? true : undefined}
        />
        <span>{length} / 2000</span>
        {errors.content && <span>{errors.content}</span>}
      </p>
      <button type="submit" disabled={pending}>
        {submitLabel}
      </button>
    </form>
  );
}
