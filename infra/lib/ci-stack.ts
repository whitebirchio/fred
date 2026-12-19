import { Duration, Stack, type StackProps, Tags } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import { CDK_QUALIFIER, GITHUB_OIDC_SUBJECT_PREFIX } from "./config.js";

/**
 * GitHub Actions → AWS without long-lived keys, as Trader does. Deployed once
 * by the owner from the laptop; CI never deploys this stack.
 *
 * The account's GitHub OIDC provider already exists: Trader's TraderCi
 * created it, and IAM allows one provider per URL. So this stack references
 * it rather than creating a second, and doesn't own it.
 */
export class CiStack extends Stack {
  readonly deployRole: iam.Role;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    Tags.of(this).add("app", "fred");

    const providerArn = `arn:aws:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`;

    this.deployRole = new iam.Role(this, "DeployRole", {
      roleName: "fred-github-deploy",
      description: "Assumed by GitHub Actions in whitebirchio/fred to run cdk deploy",
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(providerArn, {
        StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
        // main only: branches build and synth without AWS credentials.
        StringLike: { "token.actions.githubusercontent.com:sub": `${GITHUB_OIDC_SUBJECT_PREFIX}:ref:refs/heads/main` },
      }),
    });

    // The role can do nothing itself except assume CDK's bootstrap roles,
    // which perform the deploy (CDK's least-privilege pattern).
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        sid: "AssumeCdkBootstrapRoles",
        actions: ["sts:AssumeRole"],
        resources: [`arn:aws:iam::${this.account}:role/cdk-${CDK_QUALIFIER}-*-${this.account}-${this.region}`],
      }),
    );
  }
}
