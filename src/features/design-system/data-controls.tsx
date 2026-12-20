import { useState } from "react";
import { Radar } from "lucide-react";
import { MediaLightbox, Thumb, type LightboxItem } from "@/shared/ui/media";
import type { Chart, Form } from "@/entities/analytics/charts";
import { ChartPanel } from "@/shared/ui/charts/chart-panel";
import { CorrectionActions } from "@/shared/ui/correction-actions";
import { Select } from "@/shared/ui/fields";
const day = "2025-03-01";

export function ImagePreview() {
  const [open, setOpen] = useState(false);
  const item: LightboxItem = {
    sourceName: "Example bulletin",
    dispatchId: "preview",
    at: day,
    media: { kind: "photo", url: "" },
  };
  const placeholder = (
    <Radar aria-hidden className="aspect-square w-full max-w-80 bg-selected p-[12%] text-primary" />
  );
  return (
    <>
      <Thumb
        m={item.media}
        sourceName={item.sourceName}
        blur={false}
        placeholder={placeholder}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <MediaLightbox
          items={[item]}
          index={0}
          blur={false}
          placeholder={placeholder}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
const forms: Form[] = [
  "line",
  "area",
  "column",
  "stack",
  "scatter",
  "survival",
  "bar",
  "donut",
  "clock",
  "matrix",
  "calendar",
  "gantt",
  "box",
  "pareto",
  "waterfall",
  "race",
  "tree",
  "interval",
  "pair",
  "bullet",
  "graph",
  "flow",
];

export function Charts() {
  const [form, set] = useState<Form>("area");
  const time = ["line", "area", "column", "stack", "scatter", "survival", "calendar"].includes(
    form,
  );
  const seriesNames = ["line", "area", "column", "stack", "graph", "flow", "matrix"].includes(form)
    ? ["Bulletin", "Digest"]
    : ["Bulletin"];
  const chart: Chart = {
    id: 2,
    form,
    title: form === "gantt" ? "Collection duration" : "Reports by source",
    basis: "Illustrative data",
    unit: form === "gantt" ? "seconds" : "reports",
    time,
    points: seriesNames.flatMap((series, j) =>
      [8, 14, 9, 16, 19, 12, 24].map((n, i) => ({
        series,
        label: form === "clock" ? String(i * 3) : time ? "2025-03-0" + (i + 1) : "Group " + (i + 1),
        value: n - j * 5,
        n: 30,
        ...(form === "calendar"
          ? {}
          : { x: form === "gantt" ? Date.UTC(2025, 2, 1, 10, 0, i * 12) : i + 1 }),
        low: n - j * 5 - 2,
        high: n - j * 5 + 2,
      })),
    ),
  };
  return (
    <>
      <Select aria-label="Chart form" value={form} onChange={(e) => set(e.target.value as Form)}>
        {forms.map((f) => (
          <option key={f}>{f}</option>
        ))}
      </Select>
      <ChartPanel key={form} chart={chart} />
    </>
  );
}
export function Correction() {
  const [result, set] = useState("");
  return (
    <>
      <CorrectionActions
        droneId="sample"
        placement="example"
        claim={{
          value: 1200,
          date: day,
          source: "Sample",
          autoCorrection: {
            kind: "unit",
            basis: "consensus",
            applied: false,
            at: day,
            value: 1.2,
            unit: "km",
            factor: 0.001,
          },
        }}
        onDecide={async () => set("Preview complete. No changes saved.")}
      />
      <p role="status">{result}</p>
    </>
  );
}
