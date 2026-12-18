import { App } from "aws-cdk-lib";
import { fileURLToPath } from "node:url";
import { AppStack } from "../lib/app-stack.js";
import { CertsStack } from "../lib/certs-stack.js";
import { CiStack } from "../lib/ci-stack.js";
import { REGION } from "../lib/config.js";

// Account comes from the CLI profile (`--profile whitebirch` locally, the OIDC role in CI).
const app = new App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION };

new CiStack(app, "FredCi", { env });
// Deployed once from the laptop (DNS validation waits on a Cloudflare record).
const certs = new CertsStack(app, "FredCerts", { env });
// Built by `npm run build` at the repo root before synth or deploy.
const codeDir = fileURLToPath(new URL("../../dist/app", import.meta.url));
new AppStack(app, "FredProduction", { env, web: { certificate: certs.certificate, codeDir } });
