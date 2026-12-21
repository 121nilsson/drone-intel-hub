import type { Chart } from "@/entities/analytics/charts";
export function csv(c: Chart) {
  const cell = (x: string | number | undefined) => {
    let v = String(x ?? "");
    if (typeof x === "string" && /^[\s\p{Cc}]*[=+@-]/u.test(v)) v = "'" + v;
    return '"' + v.replaceAll('"', '""') + '"';
  };
  return [
    "Label,Series,Value,Unit,X,N,Low,High,Detail",
    ...c.points.map((p) =>
      [p.label, p.series, p.value, c.unit, p.x, p.n, p.low, p.high, p.detail].map(cell).join(","),
    ),
  ].join("\r\n");
}
function download(name: string, data: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export async function exportChart(c: Chart, container: HTMLElement, kind: string) {
  const name = "analytics-" + c.id + "." + kind;
  if (kind === "csv") return download(name, new Blob([csv(c)], { type: "text/csv;charset=utf-8" }));
  const svg = container.querySelector("svg");
  if (!svg) throw Error();
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const style = getComputedStyle(svg);
  for (const key of [
    "card",
    "foreground",
    "background",
    "border",
    "muted-foreground",
    "success",
    "destructive",
    "warning",
    "chart-1",
    "chart-2",
    "chart-3",
    "chart-4",
    "chart-5",
  ])
    clone.style.setProperty("--" + key, style.getPropertyValue("--" + key));
  clone.style.color = style.color;
  clone.style.background = style.getPropertyValue("--card");
  clone.style.fontFamily = "monospace";
  const width = svg.viewBox.baseVal.width;
  clone.setAttribute("width", String(width * 2));
  clone.setAttribute("height", "544");
  clone.setAttribute("viewBox", `0 -30 ${width} 272`);
  const title = document.createElementNS(svg.namespaceURI, "text");
  title.setAttribute("x", "6");
  title.setAttribute("y", "-10");
  title.textContent = c.title + " · " + c.unit;
  if (title.textContent.length * 7.5 > width - 12) {
    title.setAttribute("textLength", String(width - 12));
    title.setAttribute("lengthAdjust", "spacingAndGlyphs");
  }
  clone.append(title);
  const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" });
  if (kind === "svg") return download(name, blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width * 2;
    canvas.height = 544;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    if (!png) throw Error();
    download(name, png);
  } finally {
    URL.revokeObjectURL(url);
  }
}
