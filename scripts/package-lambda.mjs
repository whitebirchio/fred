// Turn Next's standalone output into the Lambda Web Function's code directory
// (dist/app; CDK uploads it). The same packaging as Trader's dashboard
// (apps/dashboard/scripts/package.mjs in whitebirchio/trader): the runtime
// loads index.js at the root and waits for a server on
// AWS_LAMBDA_HTTP_ENDPOINT; Next's standalone server reads HOSTNAME and PORT.
import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = here("../dist/app/");
rmSync(here("../dist/"), { recursive: true, force: true });
cpSync(here("../.next/standalone/"), out, { recursive: true });
// Standalone output leaves static assets and public/ to the host. CloudFront
// caches /_next/static at the edge, but the server must still have them.
cpSync(here("../.next/static/"), `${out}.next/static/`, { recursive: true });
if (existsSync(here("../public/"))) cpSync(here("../public/"), `${out}public/`, { recursive: true });
// Never ship local secrets: Next copies .env* files into standalone output.
for (const f of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  rmSync(`${out}${f}`, { force: true });
}
writeFileSync(
  `${out}index.js`,
  `const endpoint = process.env.AWS_LAMBDA_HTTP_ENDPOINT ?? "127.0.0.1:3000";
const at = endpoint.lastIndexOf(":");
process.env.HOSTNAME = endpoint.slice(0, at);
process.env.PORT = endpoint.slice(at + 1);
// Lambda spins idle environments down with SIGTERM; Next's standalone server
// doesn't handle it, so exit cleanly instead of reporting a runtime error.
process.on("SIGTERM", () => process.exit(0));
require("./server.js");
`,
);
// CommonJS, like Next's generated server.js: Fred's package.json (copied into
// the standalone output) has no "type": "module". Trader's dashboard is an ESM
// package, which is why its index.js uses import instead.
writeFileSync(`${out}package.json`, JSON.stringify({ private: true }));
console.log("packaged dist/app");
