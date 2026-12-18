// ---------------------------------------------------------------------------
// Load Fred's secrets from SSM Parameter Store into process.env, once per
// execution environment, before the server takes its first request (Next
// awaits `register()` before it is ready). docs/DEPLOY.md.
//
// Only on AWS: the Web Function sets SECRETS_PATH (infra/lib/web.ts). Locally
// it is unset and secrets come from .env as before.
//
// Why here and not a per-request loader like Trader's dashboard config: the
// database client (src/db/index.ts) reads DATABASE_URL synchronously, and
// every route touches the database. Rotation takes effect when an environment
// starts -- they spin down after a few idle minutes, so in practice soon; to
// force it, publish a new revision (any deploy).
// ---------------------------------------------------------------------------

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const path = process.env.SECRETS_PATH;
  if (!path) return;

  const { SECRET_NAMES } = await import("./lib/auth/config");
  const { SSMClient, GetParametersCommand } = await import("@aws-sdk/client-ssm");
  try {
    const out = await new SSMClient({}).send(
      new GetParametersCommand({
        Names: SECRET_NAMES.map((n) => `${path}${n}`),
        WithDecryption: true,
      }),
    );
    for (const p of out.Parameters ?? []) {
      if (p.Name && p.Value) process.env[p.Name.slice(path.length)] = p.Value;
    }
    const missing = (out.InvalidParameters ?? []).map((n) => n.slice(path.length));
    if (missing.length) {
      // Names only, never values. The proxy then fails closed with a 503.
      console.error(JSON.stringify({ level: "error", message: "missing SSM parameters", missing }));
    }
  } catch (err) {
    // Leave everything unset: the proxy answers 503 rather than serving
    // anything half-configured.
    console.error(
      JSON.stringify({
        level: "error",
        message: "could not read SSM parameters",
        error: err instanceof Error ? err.name : String(err),
      }),
    );
  }
}
