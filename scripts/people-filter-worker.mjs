// The process the people filter runs its image model in (src/shared/infra/media/image-vectors.server.ts
// starts it, feeds it and ends it). A process of its own because the model is synchronous work of a
// tenth of a second or more a picture and holds about 300 MB: here it can neither delay a page nor
// keep the memory once the run is over. It takes the lowest CPU priority and one thread, and it gets
// pixels the server has already decoded and shrunk, never a file somebody else wrote.
//
// Not part of the server bundle: it is started by path, and the Dockerfile copies it with the two
// files of onnxruntime-web it needs.

import fs from "node:fs";
import os from "node:os";
import * as ort from "onnxruntime-web/wasm";

const SIDE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];

try {
  os.setPriority(os.constants.priority.PRIORITY_LOW);
} catch {
  // Not allowed here: the pauses between pictures still hold the load down.
}

ort.env.wasm.numThreads = 1;
ort.env.logLevel = "error";

const cpuMs = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

let session;
const PIXELS = SIDE * SIDE;
/** One buffer for every picture, so a run of hundreds leaves nothing for the collector. */
const input = new Float32Array(3 * PIXELS);

async function load(model) {
  // Handed over as bytes: the runtime would otherwise fetch the file, and Node fetches no file: URL.
  ort.env.wasm.wasmBinary = fs.readFileSync(
    new URL("./ort-wasm-simd-threaded.wasm", import.meta.resolve("onnxruntime-web/wasm")),
  );
  session = await ort.InferenceSession.create(fs.readFileSync(model));
}

/** RGB bytes to the model's 512 numbers, scaled to length one. */
async function vectorOf(rgb) {
  if (rgb.length !== 3 * PIXELS) throw new Error("not a square of the right size");
  for (let i = 0; i < PIXELS; i++)
    for (let c = 0; c < 3; c++) input[c * PIXELS + i] = (rgb[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  const out = await session.run({
    pixel_values: new ort.Tensor("float32", input, [1, 3, SIDE, SIDE]),
  });
  const v = Float32Array.from(out.image_embeds.data);
  const length = Math.hypot(...v);
  if (!(length > 0)) throw new Error("the model gave no usable answer");
  return v.map((a) => a / length);
}

process.on("message", async (m) => {
  const started = performance.now();
  try {
    let vector;
    if (m.type === "load") await load(m.model);
    else vector = await vectorOf(m.rgb);
    process.send({
      id: m.id,
      ok: true,
      vector,
      ms: performance.now() - started,
      cpuMs: cpuMs(),
      memory: process.memoryUsage().rss,
    });
  } catch (e) {
    process.send({ id: m.id, ok: false, error: String(e?.message ?? e).slice(0, 300) });
  }
});
// The server went away: nothing is left to answer to.
process.on("disconnect", () => process.exit(0));
