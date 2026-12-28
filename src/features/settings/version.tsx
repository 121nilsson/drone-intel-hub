import { useEffect, useState } from "react";
import type { Deployment } from "@/shared/contracts/deployment";
import { fetchDeployment } from "@/shared/infra/ops/deployment.functions";
import { dateTime } from "@/shared/ui/format";
import { Panel } from "@/shared/ui/primitives";
import { TimeAgo } from "@/shared/ui/time-ago";

/** Which commit the server runs and when it was deployed. */
export function Version() {
  const [deployment, setDeployment] = useState<Deployment | { error: string }>();
  useEffect(() => {
    let active = true;
    // Deferred so a transport that fails synchronously still lands in the error state.
    void Promise.resolve()
      .then(() => fetchDeployment())
      .then(
        (d) => active && setDeployment(d),
        (e: unknown) =>
          active && setDeployment({ error: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      active = false;
    };
  }, []);
  return (
    <Panel id="version" title="Version">
      {deployment && "error" in deployment ? (
        <p role="alert" className="text-xs text-destructive">
          The version could not be read: {deployment.error}
        </p>
      ) : (
        <dl className="flex flex-wrap gap-x-16 gap-y-5 text-sm">
          <div className="min-w-0 space-y-1">
            <dt className="text-muted-foreground">Git commit</dt>
            <dd>
              {!deployment ? (
                "Reading…"
              ) : deployment.commit ? (
                <span className="break-all font-mono">{deployment.commit}</span>
              ) : (
                "Not recorded in this build"
              )}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-muted-foreground">Deployed</dt>
            <dd>
              {!deployment ? (
                "Reading…"
              ) : deployment.deployedAt ? (
                <>
                  <span className="font-mono tabular-nums">
                    {dateTime(deployment.deployedAt)} UTC
                  </span>{" "}
                  <TimeAgo iso={deployment.deployedAt} className="text-muted-foreground" />
                </>
              ) : (
                "Not recorded on this server"
              )}
            </dd>
          </div>
        </dl>
      )}
    </Panel>
  );
}
