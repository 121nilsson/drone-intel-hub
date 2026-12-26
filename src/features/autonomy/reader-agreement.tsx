import type { AuditStatus } from "@/shared/contracts/verification";
import { pctPrecise } from "@/shared/ui/format";
import { CardGrid, Panel, Tag } from "@/shared/ui/primitives";
import { Stat } from "@/shared/ui/stat";
import { useAuditStatus } from "./use-autonomy-status";

type Reader = NonNullable<AuditStatus["reader"]>;

const sum = (t: { yes: number; no: number }) => t.yes + t.no;

function Figures({ reader }: { reader: Reader }) {
  const a = reader.agreement;
  return (
    <>
      <p className="mb-3 text-xs text-muted-foreground">
        On the claims a person answered in the audit that the second reader had also read. Its vote
        comes from the injected-error controls, not from these answers; this is a cross-check.
        {reader.independenceUnknown > 0 &&
          ` ${reader.independenceUnknown} of these claims do not record the model that extracted them, so the reader may have been that model.`}
      </p>
      <CardGrid>
        <Stat
          label="Said supported, and the person found it wrong"
          value={`${a.supported.no} of ${sum(a.supported)}`}
          hint={`at most ${pctPrecise(reader.supportedErrorBound)} (95%)`}
        />
        <Stat
          label="Opposed it, and the person found it right"
          value={`${a.unsupported.yes} of ${sum(a.unsupported)}`}
          hint={`${sum(a.contradicted)} contradicted, ${sum(a.notFound)} not found, ${sum(a.legacyUnsupported)} from before the two were told apart`}
        />
        <Stat label="Could not say" value={`${a.uncertain}`} />
      </CardGrid>
      {reader.afterDraw && (
        <p className="mt-3 text-xs text-muted-foreground">
          Read after the claim was drawn, apart from the figures above: {reader.afterDraw.measured}{" "}
          claims, {reader.afterDraw.blind} of them before the person answered.
        </p>
      )}
      {reader.legacy && (
        <p className="mt-1 text-xs text-muted-foreground">
          {reader.legacy.measured} older readings are kept as history; they were written before a
          reading was tied to a claim version and are not counted above.
        </p>
      )}
    </>
  );
}

/** The second reader against a person's answers, beside the second reader's own figures. */
export function ReaderAgreement() {
  const { data: status, error } = useAuditStatus();
  const reader = status?.reader;
  return (
    <Panel
      title="Second reader against a person's answers"
      right={reader && <Tag tone="muted">{reader.measured} claims compared</Tag>}
    >
      {reader ? (
        <Figures reader={reader} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {error
            ? `The audit could not be read (${error}).`
            : !status
              ? "Loading the audit…"
              : status.available
                ? "No audited claim has a reading by the second reader yet."
                : "The audit needs the server database."}
        </p>
      )}
    </Panel>
  );
}
