import { z } from "zod";

const DateValue = z.strictObject({ $pondDate: z.iso.datetime() });
const ByteValue = z.strictObject({
  $pondBytes: z.array(z.number().int().min(0).max(255)),
});
/** Explore's maps travel as numeric typed arrays; their raw bytes keep every value exact, NaN included. */
const TYPED_ARRAYS = {
  Int32Array,
  Float32Array,
  Float64Array,
} as const;
type TypedArrayName = keyof typeof TYPED_ARRAYS;
type NumericArray = InstanceType<(typeof TYPED_ARRAYS)[TypedArrayName]>;
const TypedValue = z.strictObject({
  $pondTyped: z.enum(["Int32Array", "Float32Array", "Float64Array"]),
  base64: z.string(),
});
export type WebValue =
  | string
  | number
  | boolean
  | null
  | Date
  | Uint8Array
  | NumericArray
  | Array<WebValue>
  | { [key: string]: WebValue | undefined };
type JsonValue = z.infer<ReturnType<typeof z.json>>;

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === "[object Uint8Array]";
}

type HostValue = JsonValue | Date | Uint8Array | NumericArray | undefined;

function typedArrayName(value: HostValue): TypedArrayName | null {
  const tag = Object.prototype.toString.call(value).slice(8, -1);
  return tag === "Int32Array" ||
    tag === "Float32Array" ||
    tag === "Float64Array"
    ? tag
    : null;
}

/** Chunks keep `String.fromCharCode` under the engine's argument limit for large maps. */
const BASE64_CHUNK = 32_768;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += BASE64_CHUNK)
    binary += String.fromCharCode(
      ...bytes.subarray(start, start + BASE64_CHUNK),
    );
  return btoa(binary);
}

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return buffer;
}

function isDate(value: unknown): value is Date {
  return Object.prototype.toString.call(value) === "[object Date]";
}

/** Keep IPC Date values intact without changing Pond's stored representations. */
export function stringifyWebValue<Value>(value: Value): string {
  return JSON.stringify(
    value,
    function (
      this: Record<string, HostValue>,
      key: string,
      current: JsonValue,
    ) {
      const original = this[key];
      if (isUint8Array(original)) return { $pondBytes: Array.from(original) };
      const typed = typedArrayName(original);
      if (typed && ArrayBuffer.isView(original))
        return {
          $pondTyped: typed,
          base64: bytesToBase64(
            new Uint8Array(
              original.buffer,
              original.byteOffset,
              original.byteLength,
            ),
          ),
        };
      return isDate(original) ? { $pondDate: original.toISOString() } : current;
    },
  );
}

export function parseWebValue(text: string): WebValue {
  const value: unknown = JSON.parse(
    text,
    (_key: string, current: JsonValue) => {
      const date = DateValue.safeParse(current);
      if (date.success) return new Date(date.data.$pondDate);
      const bytes = ByteValue.safeParse(current);
      if (bytes.success) return new Uint8Array(bytes.data.$pondBytes);
      const typed = TypedValue.safeParse(current);
      if (!typed.success) return current;
      return new TYPED_ARRAYS[typed.data.$pondTyped](
        base64ToBuffer(typed.data.base64),
      );
    },
  );
  /** SAFETY: JSON.parse yields JSON values, and the reviver only adds Dates and byte or numeric typed arrays, which is exactly WebValue. */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validating again would walk and copy every host response a second time
  return value as WebValue;
}
