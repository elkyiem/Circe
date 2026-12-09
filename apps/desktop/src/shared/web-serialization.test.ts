import { expect, it } from "vitest";
import { parseWebValue, stringifyWebValue } from "./web-serialization";

it("preserves binary frame replies and leaves ordinary numeric arrays intact", () => {
  const input = { frame: new Uint8Array([0, 7, 255]), values: [0, 7, 255] };
  const output = parseWebValue(stringifyWebValue(input));
  expect(output).toEqual(input);
});

it("preserves Dates, nullable values, numeric wire timestamps and nested captures", () => {
  const value = {
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    savedAt: 1234,
    nullable: null,
    rawJson: { capture: { id: "parent", quoted: { id: "quote", media: [] } } },
  };
  expect(parseWebValue(stringifyWebValue(value))).toEqual(value);
});

it("keeps Explore's typed columns exact, including a view into a larger buffer", () => {
  const backing = new Int32Array([9, -1, 2_147_483_647, -2_147_483_648, 9]);
  const value = {
    cols: backing.subarray(1, 4),
    aspects: new Float32Array([0, 1.5, Number.NaN]),
    savedAt: new Float64Array([1_765_000_000_000.25]),
  };
  const output = parseWebValue(stringifyWebValue(value));
  expect(output).toEqual({
    cols: new Int32Array([-1, 2_147_483_647, -2_147_483_648]),
    aspects: new Float32Array([0, 1.5, Number.NaN]),
    savedAt: new Float64Array([1_765_000_000_000.25]),
  });
  expect(Object.prototype.toString.call(output)).toBe("[object Object]");
});
