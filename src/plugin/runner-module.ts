import path from "node:path";
import { type ESTree, moduleRunnerTransform, parseAstAsync, type Rolldown, Visitor } from "vite";

// A module of a build as a module runner takes it. A runner asks for an
// import as the code names it, and resolves a relative `import()` against
// what the importer was asked by, which for a build is not always a path: a
// dev server resolves the imports of a module before Vite transforms it for
// a runner. So the imports of a chunk, which the bundler names by the way
// from the chunk, are by the path of the file, from the directory of the
// build, before the transform.
export async function toRunnerModule(
  chunk: Pick<Rolldown.OutputChunk, "fileName" | "code">,
): Promise<string> {
  const id = `/${chunk.fileName}`;
  const source = await runnerSource(chunk.code, path.posix.dirname(id));
  const transformed = await moduleRunnerTransform(source, null, id, source);
  return transformed?.code ?? source;
}

// The code of a chunk of `directory` as a runner takes it, before Vite
// transforms it: with the imports it names by a way from there by their path,
// `import`, `export … from` and `import()` of a string, also of a template
// literal that is one. And with an `import.meta.resolve()` where it asks for
// one: a runner's throws, and Vite asks it where the CSS of a chunk is,
// before it takes the URL of the module for that.
async function runnerSource(code: string, directory: string): Promise<string> {
  const sources: { start: number; end: number; specifier: string }[] = [];
  let resolvesImportMeta = false;
  const add = (source: ESTree.Expression | ESTree.StringLiteral | null) => {
    const specifier =
      source?.type === "Literal"
        ? source.value
        : source?.type === "TemplateLiteral" && source.expressions.length === 0
          ? source.quasis[0]!.value.cooked
          : undefined;
    if (typeof specifier === "string" && /^\.\.?\//.test(specifier)) {
      sources.push({ start: source!.start, end: source!.end, specifier });
    }
  };
  new Visitor({
    ImportDeclaration: (node) => add(node.source),
    ExportAllDeclaration: (node) => add(node.source),
    ExportNamedDeclaration: (node) => add(node.source),
    ImportExpression: (node) => add(node.source),
    MemberExpression: (node) => {
      const { object, property } = node;
      if (
        object.type === "MetaProperty" &&
        object.meta.name === "import" &&
        property.type === "Identifier" &&
        property.name === "resolve"
      ) {
        resolvesImportMeta = true;
      }
    },
  }).visit(await parseAstAsync(code));
  // From the end, so that the offsets of the ones before stay.
  for (const { start, end, specifier } of sources.sort((a, b) => b.start - a.start)) {
    const resolved = JSON.stringify(path.posix.resolve(directory, specifier));
    code = code.slice(0, start) + resolved + code.slice(end);
  }
  return resolvesImportMeta
    ? `import.meta.resolve = (specifier) => new URL(specifier, import.meta.url).href;\n${code}`
    : code;
}
