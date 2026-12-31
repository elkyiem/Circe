import type { RawImage } from "@huggingface/transformers";
import { MAX_EMBEDDING_AUDIO_SAMPLES } from "@shared/embedding-contracts";
import type { EmbeddingFrame, FRAME_TOKENS } from "@shared/embedding-contracts";
import { HostInferenceSchema } from "@shared/enrichment-contracts";
import log from "electron-log/renderer";
import { z } from "zod";
import type { FlorenceTask } from "./inference-core";
import type {
  InferenceRequest,
  InferenceResponse,
  InferenceResult,
  SerializedImage,
  SerializedVideoFrame,
} from "./inference-protocol";

/** Main-thread client for the inference Web Worker. In-thread fallback is only for a worker that never started, not one that died mid-run; Whisper in the UI renderer has crashed the process (exit 5). */

function serializeImage(image: RawImage): SerializedImage {
  const copy = new Uint8ClampedArray(image.data);
  return {
    data: copy.buffer,
    width: image.width,
    height: image.height,
    channels: image.channels,
  };
}

interface Pending {
  timer: ReturnType<typeof setTimeout>;
  resolve(value: InferenceResult): void;
  reject(error: Error): void;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;
type RequestBody = DistributiveOmit<InferenceRequest, "id">;

export const MAX_EMBEDDING_VIDEO_FRAMES = 32;
export const MAX_EMBEDDING_VIDEO_DURATION_SECONDS = 32;

export interface VideoEmbeddingFrame {
  image: RawImage;
  timestamp: number;
}

interface PreparedRequest<T extends RequestBody> {
  request: T;
  transfer: Array<Transferable>;
}

export function createAudioEmbeddingRequest(
  audio: Float32Array,
): PreparedRequest<{ op: "embedAudio"; audio: Float32Array }> {
  if (
    audio.length === 0 ||
    audio.length > MAX_EMBEDDING_AUDIO_SAMPLES ||
    !audio.every(Number.isFinite)
  ) {
    throw new Error(
      `audio must contain 1-${MAX_EMBEDDING_AUDIO_SAMPLES} finite mono 16 kHz samples`,
    );
  }
  const copy = audio.slice();
  return {
    request: { op: "embedAudio", audio: copy },
    transfer: [copy.buffer],
  };
}

export function createVideoEmbeddingRequest(
  frames: Array<VideoEmbeddingFrame>,
  duration: number,
): PreparedRequest<{
  op: "embedVideoFrames";
  frames: Array<SerializedVideoFrame>;
  duration: number;
}> {
  if (frames.length === 0 || frames.length > MAX_EMBEDDING_VIDEO_FRAMES) {
    throw new Error(
      `video must contain 1-${MAX_EMBEDDING_VIDEO_FRAMES} frames`,
    );
  }
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > MAX_EMBEDDING_VIDEO_DURATION_SECONDS
  ) {
    throw new Error(
      `video duration must be greater than 0 and at most ${MAX_EMBEDDING_VIDEO_DURATION_SECONDS} seconds`,
    );
  }

  let previousTimestamp = -1;
  for (const frame of frames) {
    if (
      !Number.isFinite(frame.timestamp) ||
      frame.timestamp < 0 ||
      frame.timestamp > duration ||
      frame.timestamp < previousTimestamp
    ) {
      throw new Error(
        "video frame timestamps must be finite, ordered, and within duration",
      );
    }
    previousTimestamp = frame.timestamp;
  }

  const serialized = frames.map((frame) => ({
    image: serializeImage(frame.image),
    timestamp: frame.timestamp,
  }));
  return {
    request: { op: "embedVideoFrames", frames: serialized, duration },
    transfer: serialized.map((frame) => frame.image.data),
  };
}

let worker: Worker | null = null;
let workerReady: Promise<void> | null = null;
let rejectReady: (error: Error) => void = () => {};
let startupTimer: ReturnType<typeof setTimeout> | undefined;
let workerBroken = false;
let workerEverStarted = false;
let nextId = 1;
const pending = new Map<number, Pending>();
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let releaseWhenIdle = false;

const DISPOSE_TIMEOUT_MS = 5000;

/** Ends the worker once nothing is in flight, so its models and WASM memory are returned to the system. Resolves when it has ended, or at once when work is in flight (it then ends on the next idle). */
export function releaseIdleInferenceWorker(): Promise<void> {
  releaseWhenIdle = true;
  if (pending.size > 0) return Promise.resolve();
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  releaseWhenIdle = false;
  const current = worker;
  if (!current) return Promise.resolve();
  return new Promise((resolve) => {
    const id = nextId++;
    const finish = (): void => {
      clearTimeout(timer);
      if (pending.size === 0 && worker === current) {
        current.terminate();
        worker = null;
        workerReady = null;
        releaseWhenIdle = false;
      }
      resolve();
    };
    /** A worker wedged in dispose still has to end, or the sweep would wait on it forever. */
    const timer = setTimeout(() => {
      if (pending.delete(id)) finish();
    }, DISPOSE_TIMEOUT_MS);
    pending.set(id, { timer, resolve: finish, reject: finish });
    try {
      current.postMessage({ id, op: "dispose" } satisfies InferenceRequest);
    } catch {
      pending.delete(id);
      finish();
    }
  });
}

function scheduleIdleRelease(): void {
  if (pending.size > 0 || !worker) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(
    () => void releaseIdleInferenceWorker(),
    releaseWhenIdle ? 0 : 15_000,
  );
}

function failAllPending(error: Error): void {
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(error);
  }
  pending.clear();
}

function breakWorker(error: Error): void {
  clearTimeout(startupTimer);
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  releaseWhenIdle = false;
  workerBroken = true;
  worker?.terminate();
  worker = null;
  rejectReady(error);
  failAllPending(error);
  window.dispatchEvent(
    new CustomEvent("enrichment-worker-failed", { detail: error.message }),
  );
}

function ensureWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    const w = new Worker(new URL("./inference-worker.ts", import.meta.url), {
      type: "module",
    });
    const startup = Promise.withResolvers<void>();
    const ready = startup.resolve;
    workerReady = startup.promise;
    rejectReady = startup.reject;
    startupTimer = setTimeout(
      () =>
        breakWorker(new Error("The inference worker did not become ready.")),
      30_000,
    );
    w.onmessage = (
      event: MessageEvent<InferenceResponse | { ready: true }>,
    ) => {
      const msg = event.data;
      if ("ready" in msg) {
        clearTimeout(startupTimer);
        ready();
        log.info("[inference] worker ready");
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error));
      scheduleIdleRelease();
    };
    w.onerror = (event) => {
      log.error("[inference] worker crashed", {
        type: event.type,
        message: event.message,
        filename: event.filename,
        line: event.lineno,
        column: event.colno,
        pending: pending.size,
      });
      breakWorker(
        new Error(
          event.message || "The inference worker stopped unexpectedly.",
        ),
      );
    };
    worker = w;
    workerEverStarted = true;
    return w;
  } catch (error) {
    log.error(
      "[inference] failed to start worker; using in-thread inference",
      error,
    );
    workerBroken = true;
    return null;
  }
}

const TextSchema = z.string();
const ScoresSchema = z.array(z.number());
const VectorSchema = z.instanceof(Float32Array);
const VectorsSchema = z.array(VectorSchema);
const FramesSchema = z.array(
  z.object({
    pixels: z.instanceof(Uint8Array),
    positions: z.instanceof(BigInt64Array),
  }),
);

async function callWorker<T extends InferenceResult>(
  result: z.ZodType<T>,
  msg: RequestBody,
  transfer: Array<Transferable>,
): Promise<T> {
  if (document.documentElement.dataset.enrichmentOwner !== "true")
    return callHost(result, msg);
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const w = ensureWorker();
  if (!w) throw new Error("inference worker unavailable");
  await workerReady;
  if (worker !== w || workerBroken)
    throw new Error("The inference worker stopped.");
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        breakWorker(
          new Error("The inference request timed out. Retry Check Library."),
        ),
      300_000,
    );
    pending.set(id, {
      timer,
      resolve: (value) => {
        const parsed = result.safeParse(value);
        if (parsed.success) resolve(parsed.data);
        else reject(parsed.error);
      },
      reject,
    });
    const request: InferenceRequest = { id, ...msg };
    try {
      w.postMessage(request, transfer);
    } catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      scheduleIdleRelease();
      reject(error);
    }
  });
}

function toImage(image: SerializedImage) {
  return { ...image, data: new Uint8ClampedArray(image.data) };
}

async function callHost<T extends InferenceResult>(
  schema: z.ZodType<T>,
  message: RequestBody,
): Promise<T> {
  const input = HostInferenceSchema.parse(
    "image" in message
      ? { ...message, image: toImage(message.image) }
      : "images" in message
        ? { ...message, images: message.images.map(toImage) }
        : "frames" in message
          ? {
              ...message,
              frames: message.frames.map((frame) => ({
                ...frame,
                image: toImage(frame.image),
              })),
            }
          : message,
  );
  const raw = await window.pond.query("enrichment.infer", input);
  const vector = z.array(z.number().finite());
  const value =
    input.op === "embedTexts"
      ? z
          .array(vector)
          .parse(raw)
          .map((v) => Float32Array.from(v))
      : ["clipImage", "embedAudio", "embedVideoFrames"].includes(input.op)
        ? Float32Array.from(vector.parse(raw))
        : raw;
  return schema.parse(value);
}

/** A model-level rejection while the worker is healthy propagates as-is. A worker that died mid-run must not resume on the UI thread. */
async function viaWorker<T>(
  run: () => Promise<T>,
  fallback: () => Promise<T>,
): Promise<T> {
  if (workerBroken) {
    if (workerEverStarted) throw new Error("inference worker crashed");
    return fallback();
  }
  try {
    return await run();
  } catch (error) {
    if (workerBroken && workerEverStarted) {
      throw error;
    }
    if (workerBroken) {
      return fallback();
    }
    throw error;
  }
}

export function inferFlorence(
  image: RawImage,
  task: FlorenceTask,
): Promise<string> {
  return viaWorker(
    () => {
      const img = serializeImage(image);
      return callWorker(TextSchema, { op: "florence", image: img, task }, [
        img.data,
      ]);
    },
    async () => (await import("./inference-core")).coreFlorence(image, task),
  );
}

export function inferClipImage(image: RawImage): Promise<Float32Array> {
  return viaWorker(
    () => {
      const img = serializeImage(image);
      return callWorker(VectorSchema, { op: "clipImage", image: img }, [
        img.data,
      ]);
    },
    async () => (await import("./inference-core")).coreClipImage(image),
  );
}

/** Pictures or a video's frames, cut into what the embedding model's own process reads. */
export async function inferFrames(
  images: Array<RawImage>,
  kind: keyof typeof FRAME_TOKENS,
): Promise<Array<EmbeddingFrame>> {
  /** Only the enrichment owner has a worker, and this step needs no model. */
  if (document.documentElement.dataset.enrichmentOwner !== "true")
    return (await import("./embedding-frames")).embeddingFrames(images, kind);
  return viaWorker(
    () => {
      const serialized = images.map(serializeImage);
      return callWorker(
        FramesSchema,
        { op: "embeddingFrames", images: serialized, kind },
        serialized.map((image) => image.data),
      );
    },
    async () =>
      (await import("./embedding-frames")).embeddingFrames(images, kind),
  );
}

export function inferSensitiveContent(
  images: Array<RawImage>,
): Promise<Array<number>> {
  return viaWorker(
    () => {
      const serialized = images.map(serializeImage);
      return callWorker(
        ScoresSchema,
        { op: "sensitiveContent", images: serialized },
        serialized.map((image) => image.data),
      );
    },
    async () => (await import("./inference-core")).coreSensitiveContent(images),
  );
}

export async function inferEmbedTexts(
  texts: Array<string>,
): Promise<Array<Float32Array>> {
  if (texts.length > 64) {
    const vectors: Array<Float32Array> = [];
    for (let start = 0; start < texts.length; start += 64) {
      vectors.push(...(await inferEmbedTexts(texts.slice(start, start + 64))));
    }
    return vectors;
  }
  return viaWorker(
    () => callWorker(VectorsSchema, { op: "embedTexts", texts }, []),
    async () => (await import("./inference-core")).coreEmbedTexts(texts),
  );
}

export function inferEmbedAudio(audio: Float32Array): Promise<Float32Array> {
  const prepared = createAudioEmbeddingRequest(audio);
  return viaWorker(
    () => callWorker(VectorSchema, prepared.request, prepared.transfer),
    async () =>
      (await import("./inference-core")).coreEmbedAudio(prepared.request.audio),
  );
}

export function inferEmbedVideoFrames(
  frames: Array<VideoEmbeddingFrame>,
  duration: number,
): Promise<Float32Array> {
  const prepared = createVideoEmbeddingRequest(frames, duration);
  return viaWorker(
    () => callWorker(VectorSchema, prepared.request, prepared.transfer),
    async () =>
      (await import("./inference-core")).coreEmbedVideoFrames(frames, duration),
  );
}

export function inferTranscribe(audio: Float32Array): Promise<string> {
  return viaWorker(
    () => {
      const copy = audio.slice();
      return callWorker(TextSchema, { op: "transcribe", audio: copy }, [
        copy.buffer,
      ]);
    },
    async () => {
      throw new Error("whisper requires the inference worker");
    },
  );
}
