import { useRef, useState } from "react";
import { canonicalJsonStringify } from "@/entities/drone/claim-fingerprint";
import { hasCorrectionProposal } from "@/entities/drone/correction-decisions";
import type { AutoCorrection, SpecClaim } from "@/entities/drone/types";
import type { CorrectionResponse } from "@/shared/contracts/catalog";
import { Input } from "./fields";
import { Btn } from "./primitives";

type ActionsProps = {
  onDecide: (response: CorrectionResponse) => Promise<unknown>;
  disabled?: boolean;
};

export function CorrectionActions({
  droneId,
  placement,
  claim,
  ...actions
}: ActionsProps & { droneId: string; placement: string; claim: SpecClaim }) {
  if (!claim.autoCorrection) return null;
  // A refresh can preserve the claim ID and proposal while changing the evidence under review.
  return (
    <CorrectionForm
      key={canonicalJsonStringify([droneId, placement, claim])}
      proposal={claim.autoCorrection}
      {...actions}
    />
  );
}

function CorrectionForm({
  proposal,
  onDecide,
  disabled,
}: ActionsProps & { proposal: AutoCorrection }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const hasProposal = hasCorrectionProposal(proposal);
  const locked = disabled || saving;

  async function submit(response: CorrectionResponse) {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await onDecide(response);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The correction could not be saved.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function edit(open: boolean) {
    setEditing(open);
    setChecked(false);
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (editing && value.trim())
          void submit({ outcome: "enter_replacement", value, sourceChecked: checked });
      }}
    >
      {editing && (
        <label className="block text-xs">
          Replacement figure
          <Input
            autoFocus
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setChecked(false);
            }}
            disabled={locked}
          />
        </label>
      )}
      {(hasProposal || editing) && (
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            disabled={locked}
          />
          I checked this replacement against the source
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {editing ? (
          <>
            <Btn type="submit" size="sm" disabled={locked || !value.trim()}>
              Save replacement
            </Btn>
            <Btn
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => edit(false)}
            >
              Cancel
            </Btn>
          </>
        ) : (
          <>
            {hasProposal && (
              <Btn
                type="button"
                size="sm"
                disabled={locked}
                onClick={() => void submit({ outcome: "accept_proposal", sourceChecked: checked })}
              >
                Accept correction
              </Btn>
            )}
            <Btn
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => void submit({ outcome: "confirm_original" })}
            >
              Figure is right
            </Btn>
            <Btn
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => void submit({ outcome: "reject_without_replacement" })}
            >
              Reject figure
            </Btn>
            <Btn
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => edit(true)}
            >
              Enter replacement
            </Btn>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
