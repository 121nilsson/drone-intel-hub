"use client";

import { useState, useCallback, useRef } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Field, Input, Select, Textarea } from "@/shared/ui/fields";
import { Btn, Segmented } from "@/shared/ui/primitives";
import { useServices } from "@/shared/infra/use-services";
import type { SpecAttribute, SpecClaim } from "@/entities/drone/types";
import { ANALYST_SOURCE, specIdentity } from "@/entities/drone/claim-review";
import { attributeSemantic } from "@/entities/drone/spec-engine";
import { canonicalUnitForSemantic } from "@/entities/normalization/semantic";
import { normalizeQuantity } from "@/entities/normalization/units";

interface AddSpecFormProps {
  droneId: string;
  droneName: string;
  specs: SpecAttribute[];
}

type Mode = "existing" | "new";

/**
 * Manual specification entry for a dossier page. Lets an analyst record a manufacturer or
 * observed figure as an analyst-owned claim on an attribute (existing or new). The claim is
 * reviewed "confirmed" by the analyst, so it feeds consensus like any other source.
 */
export function AddSpecForm({ droneId, droneName, specs }: AddSpecFormProps) {
  const svc = useServices();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("existing");
  const [selectedKey, setSelectedKey] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [unit, setUnit] = useState("");
  const [value, setValue] = useState("");
  const [evidence, setEvidence] = useState("");
  const [source, setSource] = useState(ANALYST_SOURCE);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const pendingClaim = useRef<{ input: string; claim: SpecClaim } | null>(null);
  const activeKey = selectedKey || (specs[0] ? specIdentity(specs[0]) : "");

  const resetForm = useCallback(() => {
    pendingClaim.current = null;
    setMode("existing");
    setSelectedKey("");
    setNewKey("");
    setNewLabel("");
    setUnit("");
    setValue("");
    setEvidence("");
    setSource(ANALYST_SOURCE);
    setError("");
  }, []);

  const submit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      setError("");
      setSubmitting(true);
      try {
        const at = new Date().toISOString();
        const selected = specs.filter((s) => specIdentity(s) === activeKey);
        if (mode === "existing" && selected.length !== 1)
          throw new Error("The selected attribute changed or is ambiguous. Choose it again.");
        const existing = mode === "existing" ? selected[0] : undefined;
        const key = existing?.key ?? newKey.trim();
        const label = mode === "new" ? newLabel.trim() : existing?.label || key;

        if (!key || !label) throw new Error("Key and label are required");
        if (!value.trim()) throw new Error("Value is required");

        // Read the stored semantic before normalising: an attribute saved under a key that does
        // not name it (a load factor filed as "structural ceiling") would otherwise be read as a
        // mass, turning "9 g" of load into 9 grams.
        const semantic = attributeSemantic(existing ?? { key, label });

        // A bare number plus a unit is read as the figure in that unit ("150" + "km/h"), so the
        // unit field takes part in normalisation for an existing attribute as well as a new one.
        const typed = value.trim();
        const numeric = Number(typed);
        const text = unit.trim() && Number.isFinite(numeric) ? `${typed} ${unit.trim()}` : typed;

        // Parse the value like addAnalystClaim does: quantity first, then bare number, then text.
        const normalized = normalizeQuantity(text, { semantic });
        const claimValue =
          normalized?.canonicalValue ?? (Number.isFinite(numeric) ? numeric : typed);

        const input = JSON.stringify([mode, key, label, activeKey, text, evidence, source]);
        const claim: SpecClaim =
          pendingClaim.current?.input === input
            ? pendingClaim.current.claim
            : {
                id: crypto.randomUUID(),
                value: claimValue,
                ...(normalized
                  ? {
                      raw: text,
                      normalized,
                      normalizationConfidence: normalized.confidence,
                    }
                  : Number.isFinite(numeric)
                    ? {}
                    : { raw: typed }),
                ...(evidence.trim() ? { evidence: evidence.trim() } : {}),
                source: source.trim() || ANALYST_SOURCE,
                date: at,
                extractionEngine: "analyst",
                review: { verdict: "confirmed", at, by: "analyst" },
              };
        pendingClaim.current = { input, claim };

        // The semantic above is the one normalisation used; a new attribute keeps the derived one
        // and a known one keeps its stored unit, so the claim and the spec never disagree.
        const canonicalUnit = existing?.canonicalUnit ?? canonicalUnitForSemantic(semantic);

        const spec: SpecAttribute = existing
          ? { ...existing, claims: [claim] }
          : {
              key,
              label,
              ...(unit.trim() ? { unit: unit.trim() } : {}),
              ...(semantic ? { semantic } : {}),
              ...(canonicalUnit ? { canonicalUnit } : {}),
              claims: [claim],
              discoveredBy: "analyst",
            };

        await svc.catalog.addSpecClaim(droneId, spec, Boolean(existing));

        setOpen(false);
        resetForm();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setSubmitting(false);
      }
    },
    [
      droneId,
      svc.catalog,
      mode,
      activeKey,
      specs,
      newKey,
      newLabel,
      unit,
      value,
      evidence,
      source,
      resetForm,
    ],
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Cancel, Escape and a tap outside all leave a clean form for the next time.
        if (!next) resetForm();
      }}
    >
      <SheetTrigger asChild>
        <Btn variant="ghost">Add specification</Btn>
      </SheetTrigger>
      <SheetContent className="sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Add specification</SheetTitle>
          <SheetDescription>
            Record a manufacturer or observed figure for {droneName}. Stored as an analyst claim on{" "}
            {mode === "existing" ? "an existing attribute" : "a new attribute"}.
          </SheetDescription>
        </SheetHeader>
        <form onSubmit={submit} className="space-y-4 p-4">
          {error && (
            <p role="alert" className="bg-destructive/10 p-2 text-xs text-destructive">
              {error}
            </p>
          )}
          <Segmented
            label="Attribute"
            value={mode}
            onChange={setMode}
            options={[
              { value: "existing", label: "Existing attribute" },
              { value: "new", label: "New attribute" },
            ]}
          />
          {mode === "existing" ? (
            <Field label="Attribute">
              {(id) => (
                <Select
                  id={id}
                  value={activeKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  className="w-full"
                >
                  {[...new Set(specs.map(specIdentity))].map((identity) => {
                    const rows = specs.filter((s) => specIdentity(s) === identity);
                    return (
                      <option key={identity} value={identity} disabled={rows.length !== 1}>
                        {rows[0]!.label}
                        {rows.length !== 1 ? " (ambiguous)" : ""}
                      </option>
                    );
                  })}
                </Select>
              )}
            </Field>
          ) : (
            <>
              <Field label="Key">
                {(id) => (
                  <Input
                    id={id}
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    placeholder="max_speed"
                  />
                )}
              </Field>
              <Field label="Label">
                {(id) => (
                  <Input
                    id={id}
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="Maximum speed"
                  />
                )}
              </Field>
            </>
          )}
          <Field label="Value">
            {(id) => (
              <Input
                id={id}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="e.g. 150 or 150 km/h"
              />
            )}
          </Field>
          <Field
            label="Unit (optional)"
            hint="Read together with a bare number: 150 with km/h is 150 km/h."
          >
            {(id) => (
              <Input
                id={id}
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="e.g. km/h"
              />
            )}
          </Field>
          <Field label="Evidence (optional)">
            {(id) => (
              <Textarea
                id={id}
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
                placeholder="Verbatim quote from the source"
              />
            )}
          </Field>
          <Field label="Source">
            {(id) => (
              <Input
                id={id}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="Analyst"
              />
            )}
          </Field>
          <div className="flex justify-end gap-2 pt-4">
            <Btn
              variant="ghost"
              onClick={() => {
                setOpen(false);
                resetForm();
              }}
            >
              Cancel
            </Btn>
            <Btn type="submit" variant="primary" disabled={submitting}>
              {submitting ? "Saving…" : "Add claim"}
            </Btn>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
