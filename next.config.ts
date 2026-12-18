import type { NextConfig } from "next";

/** Fred's public name (infra/lib/config.ts holds the same value for CDK). */
const APP_DOMAIN = "fred.whitebirch.io";

const nextConfig: NextConfig = {
  // A self-contained server for the Lambda Web Function
  // (scripts/package-lambda.mjs; docs/DEPLOY.md).
  output: "standalone",
  poweredByHeader: false,
  // Keep the dev-only embedded database external so Turbopack doesn't bundle
  // its WASM (it self-locates files on disk). Nothing imports PGlite
  // statically, so it never enters the deployed bundle either.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Fred uses no next/image, so the image optimiser (a server-side
  // fetch-and-transcode endpoint) stays off.
  images: { unoptimized: true },
  experimental: {
    serverActions: {
      // CloudFront signs its request to the Web Function, so the Host the
      // server sees is the function's own domain, not fred.whitebirch.io.
      // Next's CSRF check compares a Server Action's Origin with that Host
      // and would refuse every form; this names the one real origin.
      allowedOrigins: [APP_DOMAIN],
    },
  },
};

export default nextConfig;
