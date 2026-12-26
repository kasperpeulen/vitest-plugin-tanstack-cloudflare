import { env } from "cloudflare:workers";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { setCookie } from "@tanstack/react-start/server";
import logo from "../logo.svg?no-inline";

const list = createServerFn().handler(async () => {
  const { results } = await env.DB.prepare("select name from people order by id").all();
  return results.map(({ name }) => String(name));
});

const add = createServerFn({ method: "POST" })
  .validator((name: string) => name)
  .handler(async ({ data: name }) => {
    await env.DB.prepare("insert into people (name) values (?)").bind(name).run();
    setCookie("added", name, { path: "/" });
  });

export const Route = createFileRoute("/people")({
  loader: () => list(),
  component: function People() {
    const router = useRouter();
    return (
      <main>
        <h1>People</h1>
        <img src={logo} alt="Logo" />
        <img src="/media/photo" alt="A photo in R2" />
        <ul>
          {Route.useLoaderData().map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            await add({ data: String(new FormData(event.currentTarget).get("name")) });
            await router.invalidate();
          }}
        >
          <label>
            Name <input name="name" />
          </label>
          <button>Add</button>
        </form>
      </main>
    );
  },
});
