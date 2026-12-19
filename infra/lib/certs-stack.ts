import { CfnOutput, Stack, type StackProps, Tags } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import type { Construct } from "constructs";
import { APP_DOMAIN } from "./config.js";

/**
 * The certificate for fred.whitebirch.io. Its own stack because DNS
 * validation waits until the owner adds the CNAME in Cloudflare (`aws acm
 * describe-certificate` lists it). Deploy once from the laptop; the web stack
 * then references it. Same shape as Trader's TraderCerts.
 */
export class CertsStack extends Stack {
  readonly certificate: acm.ICertificate;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    Tags.of(this).add("app", "fred");
    const cert = new acm.Certificate(this, "App", {
      domainName: APP_DOMAIN,
      validation: acm.CertificateValidation.fromDns(),
    });
    this.certificate = cert;
    new CfnOutput(this, "CertificateArn", { value: cert.certificateArn });
  }
}
