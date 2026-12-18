/**
 * Values shared by Fred's stacks. Not secrets: those live in SSM under
 * /fred/production/ and are written by scripts/set-secrets.sh (docs/DEPLOY.md).
 * The same account and region as Trader (whitebirchio/trader infra/lib/config.ts).
 */
export const REGION = "us-east-1";
/**
 * GitHub's immutable OIDC subject for whitebirchio/fred: org and repo IDs,
 * not names, so a renamed or re-created "fred" repo can't inherit deploy
 * rights. Requires the repo to use the immutable subject format, as Trader
 * does: `gh api -X PUT repos/whitebirchio/fred/actions/oidc/customization/sub`
 * (docs/DEPLOY.md step 3). Org 104479267, repo 1309284757.
 */
export const GITHUB_OIDC_SUBJECT_PREFIX = "repo:whitebirchio@104479267/fred@1309284757";
/** CDK's default bootstrap qualifier (shared with Trader's bootstrap); the CI role may only assume these roles. */
export const CDK_QUALIFIER = "hnb659fds";

/** Fred's public name. DNS stays in Cloudflare: a CNAME to CloudFront, DNS only. Must match next.config.ts. */
export const APP_DOMAIN = "fred.whitebirch.io";
export const SECRETS_PATH = "/fred/production/";
/**
 * Parameters the web function may read, by exact name. Must match
 * SECRET_NAMES in src/lib/auth/config.ts (infra/test checks it).
 * GOOGLE_CLIENT_ID isn't secret, but living in SSM beside its secret means a
 * new OAuth client needs no code change. ALLOWED_EMAILS keeps the household's
 * addresses out of this public repo.
 */
export const WEB_PARAMETERS = ["DATABASE_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SESSION_KEY", "ALLOWED_EMAILS"] as const;
