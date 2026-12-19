import { Stack, type StackProps, Tags } from "aws-cdk-lib";
import type { Construct } from "constructs";
import { Web, type WebProps } from "./web.js";

/** Fred's one deployed environment. Today it's only the web app; a nightly
 *  sync schedule (EventBridge Scheduler, as Trader's engine) would go here. */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps & { web: WebProps }) {
    super(scope, id, props);
    Tags.of(this).add("app", "fred");
    Tags.of(this).add("env", "production");
    new Web(this, "Web", props.web);
  }
}
