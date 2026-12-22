import { register } from "node:module";

// Minimal Node 22 ESM resolver hook so extensionless TypeScript imports (e.g. "./library")
// resolve to "./library.ts" during `node --experimental-strip-types --test`.
const hooks = `
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve as pathResolve } from "node:path";

export async function resolve(specifier, context, nextResolve) {
  if (context.parentURL && (specifier.startsWith("./") || specifier.startsWith("../")) && !/\\.[a-z0-9]+$/i.test(specifier)) {
    const base = pathResolve(dirname(fileURLToPath(context.parentURL)), specifier);
    for (const ext of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
      if (existsSync(base + ext)) {
        return nextResolve(pathToFileURL(base + ext).href, context);
      }
    }
  }
  return nextResolve(specifier, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(hooks).toString("base64")}`);
