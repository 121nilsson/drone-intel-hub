/** Who collected: what a server-side collection stamps on the posts it stores. */

import { serverBuildIdentity } from "../build-identity.server";

export const serverCollectOptions = () => ({
  collectorEnvironment: "server" as const,
  collectorBuild: serverBuildIdentity(),
});
