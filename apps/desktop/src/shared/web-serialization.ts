import { z } from "zod";

const DateValue = z.strictObject({ $pondDate: z.iso.datetime() });
const ByteValue = z.strictObject({
  $pondBytes: z.array(z.number().int().min(0).max(255)),
});
export type WebValue =
  | string
  | number
  | boolean
  | null
  | Date
  | Uint8Array
  | Array<WebValue>
  | { [key: string]: WebValue | undefined };
type JsonValue = z.infer<ReturnType<typeof z.json>>;

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === "[object Uint8Array]";
}

function isDate(value: unknown): value is Date {
  return Object.prototype.toString.call(value) === "[object Date]";
}

/** Keep IPC Date values intact without changing Pond's stored representations. */
export function stringifyWebValue<Value>(value: Value): string {
  return JSON.stringify(
    value,
    function (
      this: Record<string, JsonValue | Date | Uint8Array>,
      key: string,
      current: JsonValue,
    ) {
      const original = this[key];
      if (isUint8Array(original)) return { $pondBytes: Array.from(original) };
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
      return bytes.success ? new Uint8Array(bytes.data.$pondBytes) : current;
    },
  );
  /** SAFETY: JSON.parse yields JSON values, and the reviver only adds Dates and Uint8Arrays, which is exactly WebValue. */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validating again would walk and copy every host response a second time
  return value as WebValue;
}
