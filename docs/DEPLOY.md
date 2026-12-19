# Deploying Fred (Neon + AWS)

Fred runs the way Trader's dashboard does (whitebirchio/trader, ADR-014 and
`SPEC-dashboard.md`), in the same AWS account and region (`us-east-1`), with
every resource in CDK under [`infra/`](../infra):

| Concern | Before (Cloudflare) | Now (AWS) |
|---|---|---|
| App server | Worker via OpenNext | Next.js **standalone** server on a **Lambda Web Function** (Node 24) |
| Edge / TLS | workers.dev | **CloudFront** + a free **ACM** certificate for `fred.whitebirch.io` |
| Raw origin | n/a | IamAuth endpoint, callable only by the distribution (OAC + resource policy) |
| Sign-in | Cloudflare Access (one-time PIN) | **Google OIDC** in the app, `ALLOWED_EMAILS` allowlist ([AUTH.md](AUTH.md)) |
| Secrets | `wrangler secret put` | **SSM Parameter Store** SecureStrings under `/fred/production/` |
| Deploys | `npm run deploy` from the laptop | **GitHub Actions** on `main` through an OIDC role (no AWS keys in GitHub). `npm run deploy` stays as break-glass. |
| Logs | Workers observability | **CloudWatch Logs**, 30-day retention |
| Database | Neon | **unchanged** (Neon, same schema, same `fred_app` role) |
| DNS | n/a (workers.dev) | **Cloudflare DNS**, DNS-only CNAMEs, the same as `trader.whitebirch.io` |

**What Cloudflare keeps:** DNS for whitebirch.io (and the inbound mail routing
Trader relies on). Fred runs nothing there once the Worker is deleted (step 7).

**Cost:** Web Functions bill per request, active CPU, and memory while an
environment exists, including idle time until it scales to zero. Trader
measured this at cents a month for one person. Fred's endpoint has the same
bounds: at most 2 environments and 100 requests a second. CloudFront, ACM,
SSM standard parameters and CloudWatch at this volume are within the free tier.

## How it fits together

- `npm run build` → `next build` (standalone output) → `scripts/package-lambda.mjs`
  writes `dist/app/` with an `index.js` that starts Next's server on the port
  the Web Function runtime gives it.
- `infra/lib/web.ts` uploads `dist/app` to a versioned S3 bucket, creates the
  Web Function revision and endpoint, the CloudFront distribution, the OAC,
  and a CloudFront Function that re-encodes `+` in query strings. Without that
  function, OAC signatures fail on Google's callback (`scope=a+b`). Trader
  found this; see its SPEC-dashboard D8.
- At start, `src/instrumentation.ts` loads the five `/fred/production/`
  parameters into `process.env`. The Web Function's role can read exactly
  those names: not the path, and nothing of Trader's.
- Requests may run **60 s** (Trader uses 30). "Sync now" runs the whole
  Monarch sync inside one server action, and CloudFront's default origin
  timeout ceiling is 60 s. If a cold, two-year sync ever runs past that,
  CloudFront cuts the response. The `sync_runs` row then sits at "running",
  as on a Worker crash. Raising it past 60 s needs a CloudFront quota
  increase. Moving sync to a scheduled Lambda (as Trader's engine does) is
  the real fix if it happens.

## One-time setup

You've already done Trader's AWS prerequisites in this account: the
`whitebirch` SSO profile and `cdk bootstrap` of `us-east-1`. Fred reuses
both, and reuses the GitHub OIDC provider that `TraderCi` created.

### 1. Neon: the database (already done)

Nothing changes. `.env` keeps the **owner** URL as `DATABASE_URL` (for
`db:push`, `db:seed` and now `monarch:refresh`).

### 1b. The app's database role (already done)

The deployed app connects as `fred_app` (DML only). If you no longer have its
password, re-run [`scripts/sql/app_role.sql`](../scripts/sql/app_role.sql)'s
`ALTER ROLE fred_app PASSWORD …` with a new **alphanumeric** password
(`openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 32; echo`). Then put
the pooled URL in `.env` as:

```
FRED_APP_DATABASE_URL=postgresql://fred_app:<password>@ep-…-pooler.<region>.aws.neon.tech/neondb?sslmode=require
```

`npm run verify:dbrole` proves the role's boundary on a throwaway database.
Roles made in the Neon console get `neon_superuser`; make this one with SQL.

### 2. Google: the OAuth client

1. Google Cloud Console → **APIs & Services → OAuth consent screen**: an
   *External* app named "Fred", left in **Testing**. Add both Google
   accounts (yours and Kate's) as **test users**. Testing mode needs no
   Google review, but only test users can sign in.
2. **Credentials → Create credentials → OAuth client ID** → *Web
   application*, named "Fred". Authorized redirect URIs:
   - `https://fred.whitebirch.io/auth/callback`
   - `http://localhost:3000/auth/callback` (optional, for local testing)
3. Put the client id and secret in `.env` as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`. Add `ALLOWED_EMAILS=you@gmail.com,kate@gmail.com`.

A separate client from Trader's keeps each consent screen's name right, and
keeps either app's secret from opening the other.

### 3. AWS: secrets, CI role and certificate

```bash
aws sso login --profile whitebirch
scripts/set-secrets.sh          # .env → SSM /fred/production/*, prints names only
```

Check that this repo's OIDC tokens use the immutable subject format (org and
repo IDs) that `infra/lib/config.ts` expects. That's
`repo:whitebirchio@104479267/fred@1309284757:…`, matching Trader's. Compare:

```bash
gh api repos/whitebirchio/fred/actions/oidc/customization/sub
gh api repos/whitebirchio/trader/actions/oidc/customization/sub
```

If they differ, set Fred's the way Trader's is set. If they don't match, the
deploy role can't be assumed: CI's deploy fails, safely.

Then the two stacks CI never deploys:

```bash
cd infra
npx cdk diff FredCi --profile whitebirch                       # review the IAM change
npm run deploy:ci -- --profile whitebirch --require-approval never
npm run deploy:certs -- --profile whitebirch
```

`FredCerts` waits on DNS validation. Get the record with
`aws acm list-certificates --profile whitebirch` and then
`aws acm describe-certificate --certificate-arn … --profile whitebirch`.
Add it in **Cloudflare DNS** (`_….fred` CNAME → `….acm-validations.aws`,
**DNS only**), and the deploy completes. Leave that record in place: ACM
renews against it.

### 4. GitHub: one variable

Repo → Settings → Secrets and variables → Actions → **Variables**:

| Name | Value |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | `arn:aws:iam::<account>:role/fred-github-deploy` |

No secrets: CI never sees one. The app reads its own from SSM.

### 5. First deploy

Merge to `main` (or, from the laptop: `npm run deploy` with
`AWS_PROFILE=whitebirch`). The stack prints two outputs:

- `AppUrl`: `https://fred.whitebirch.io`
- `AppCname`: add it in Cloudflare DNS as `fred` CNAME →
  `d….cloudfront.net`, **DNS only** (proxied would put Cloudflare back in the
  path and break the certificate).

### 6. Check it

- `https://fred.whitebirch.io` → `/login` → Google → the Overview with your
  email in the header. Kate's account gets in; any other gets "Fred is
  private to its household."
- Submit something small (switch the scope bar), which exercises a server
  action through CloudFront.
- Run **Sync now** once and note how long it takes against the 60 s limit.
- The raw endpoint refuses: the Web Function's URL (Lambda console →
  `fred-web-production` → endpoint `main`) answers `403`.
- **Sign out**, then reload: back at `/login`.
- Logs: `/aws/lambda/web/fred-web-production` (and `.local`). Sign-ins log
  `signed in` / `sign-in refused`.

### 7. Retire Cloudflare

Both deployments read and write the same Neon database, so they can run side
by side for as long as you like. Once step 6 passes:

1. Install the PWA again from `https://fred.whitebirch.io` (a new origin is a
   new app) and remove the workers.dev one.
2. Cloudflare dashboard → Workers & Pages → **fred** → Settings → **Delete**.
3. Zero Trust → Access → Applications → delete Fred's application, and
   Service Auth → delete the `fred-monarch-refresh` service token.
4. Remove `CF_ACCESS_SERVICE_CLIENT_ID`/`SECRET` from `.env`.

## Day to day

- **Deploy:** merge to `main`. CI lints, typechecks, runs the auth and
  database-role checks, builds, tests and synthesizes the infra, then
  deploys. Other branches stop after the checks.
- **Schema changes:** `npm run db:push` from the laptop with the owner URL,
  **before** merging code that needs them. CI doesn't migrate: Fred has no
  migration files, and the owner credential stays off GitHub.
- **Rotate a secret:** edit `.env`, `scripts/set-secrets.sh`, then deploy (or
  wait for idle environments to be replaced).
- **Break-glass deploy:** `AWS_PROFILE=whitebirch npm run deploy`.

## Notes

- **Local development is unchanged:** `npm run dev` uses PGlite with sign-in
  skipped. `next start` and the packaged server are production builds and
  require the sign-in settings, or answer `503`.
- **Monthly close** writes to whichever database the app is pointed at. Do
  it in the deployed app (Neon); the local PGlite copy is a sandbox.
- **The Fred MCP connector.** Its server code isn't in this repository, so
  this move doesn't touch it. If it's served from the Cloudflare Worker,
  deleting the Worker (step 7) takes the connector down with it.
