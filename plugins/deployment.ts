import { definePlugin } from "nitro";
import { recordDeployment } from "../src/shared/infra/ops/deployment.server";

/** Notes at start when this version was deployed, for the Settings page. */
export default definePlugin(() => {
  recordDeployment();
});
