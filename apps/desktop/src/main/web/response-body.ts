import { Readable } from "node:stream";

/** A failed pipe has already errored or cancelled the Response body it feeds. */
function ignoreSettledPipeFailure(): void {}

/** Carries a byte Readable into a Fetch body, keeping `Readable.toWeb`'s cancel and error behavior. */
export function readableResponseBody(
  stream: Readable,
): ReadableStream<Uint8Array> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  void Readable.toWeb(stream).pipeTo(writable).catch(ignoreSettledPipeFailure);
  return readable;
}
