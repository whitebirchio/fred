import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SECRET_NAMES } from "../../src/lib/auth/config.js";
import { AppStack } from "../lib/app-stack.js";
import { CertsStack } from "../lib/certs-stack.js";
import { CiStack } from "../lib/ci-stack.js";
import { WEB_PARAMETERS } from "../lib/config.js";

const env = { account: "123456789012", region: "us-east-1" };

function synth() {
  const app = new App();
  const codeDir = mkdtempSync(join(tmpdir(), "fred-code-"));
  writeFileSync(join(codeDir, "index.js"), "");
  const certs = new CertsStack(app, "FredCerts", { env });
  const prod = new AppStack(app, "FredProduction", { env, web: { certificate: certs.certificate, codeDir } });
  const ci = new CiStack(app, "FredCi", { env });
  return { prod: Template.fromStack(prod), ci: Template.fromStack(ci) };
}

describe("FredProduction", () => {
  const { prod } = synth();

  it("grants exactly the app's parameters, by name", () => {
    assert.deepEqual([...WEB_PARAMETERS].sort(), [...SECRET_NAMES].sort());
    const policies = prod.findResources("AWS::IAM::Policy");
    const ssm = Object.values(policies)
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .filter((s: { Action: string | string[] }) => [s.Action].flat().some((a) => a.startsWith("ssm:")));
    assert.equal(ssm.length, 1);
    assert.equal(ssm[0].Action, "ssm:GetParameters");
    const resources = [ssm[0].Resource].flat().map((r: unknown) => JSON.stringify(r));
    assert.equal(resources.length, SECRET_NAMES.length);
    for (const name of SECRET_NAMES) assert.ok(resources.some((r: string) => r.includes(`parameter/fred/production/${name}"`)), name);
    assert.ok(!resources.join().includes("*"));
  });

  it("closes the raw endpoint: IamAuth, callable only by this distribution", () => {
    prod.resourceCountIs("AWS::Lambda::WebFunction", 1);
    prod.hasResourceProperties("AWS::Lambda::WebFunctionEndpoint", { AuthType: "IamAuth" });
    prod.hasResourceProperties("AWS::Lambda::ResourcePolicy", {
      PolicyDocument: {
        Statement: [Match.objectLike({ Principal: { Service: "cloudfront.amazonaws.com" }, Condition: { StringEquals: { "aws:SourceArn": Match.anyValue() } } })],
      },
    });
    prod.hasResourceProperties("AWS::CloudFront::OriginAccessControl", {
      OriginAccessControlConfig: Match.objectLike({ OriginAccessControlOriginType: "lambda", SigningBehavior: "always-amz-auth" }),
    });
  });

  it("serves fred.whitebirch.io over HTTPS only, never caching pages", () => {
    prod.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        Aliases: ["fred.whitebirch.io"],
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: "redirect-to-https", CachePolicyId: "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" }),
      }),
    });
  });

  it("keeps cost bounded", () => {
    prod.hasResourceProperties("AWS::Lambda::WebFunctionEndpoint", { ScalingConfig: { MaxEnvironments: 2 } });
  });
});

describe("FredCi", () => {
  const { ci } = synth();

  it("trusts only main of this repo's immutable subject, and can only assume CDK roles", () => {
    ci.resourceCountIs("AWS::IAM::OIDCProvider", 0);
    ci.hasResourceProperties("AWS::IAM::Role", {
      RoleName: "fred-github-deploy",
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Condition: {
              StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
              StringLike: { "token.actions.githubusercontent.com:sub": "repo:whitebirchio@104479267/fred@1309284757:ref:refs/heads/main" },
            },
          }),
        ],
      },
    });
    ci.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: { Statement: [Match.objectLike({ Action: "sts:AssumeRole" })] },
    });
  });
});
