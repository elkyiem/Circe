import { FIELD_META } from "@pond/schema/filters/meta";
import { isPredicateList } from "@pond/schema/filters/types";
import type {
  FieldId,
  Predicate,
  PredicateValue,
} from "@pond/schema/filters/types";
import { z } from "zod";
import { DATE_PRESETS, parseSearchInput } from "./syntax";

/** Circé: `key:value` tokens typed in the search box that become filter chips. */

/** Keyword search owns `title:`, `tags:`, `url:`, `folder:`, `creator:`, `notes:` and `extension:`, so their fields never turn into chips. */
const TYPED_FIELDS: ReadonlySet<FieldId> = new Set<FieldId>([
  "type",
  "shape",
  "aspect",
  "color",
  "savedAt",
  "publishedAt",
  "modifiedAt",
  "takenAt",
  "rating",
  "favorite",
  "fileSize",
  "duration",
  "width",
  "height",
  "bpm",
  "fileCount",
  "list",
  "inbox",
  "importedFrom",
  "sensitiveContent",
]);

/** Search-box examples, also listed in the search bar's context menu. */
export const TYPED_FILTER_EXAMPLES: ReadonlyArray<string> = [
  "type:video",
  "color:blue",
  "saved:past-month",
  "rating>=4",
  "size>10mb",
  "duration<3m",
  "fav:yes",
];

const SIZE_KEYS = new Set(["size", "filesize"]);
const DURATION_KEYS = new Set(["duration", "length"]);
const BYTES = new Map([
  ["b", 1],
  ["kb", 1e3],
  ["mb", 1e6],
  ["gb", 1e9],
  ["tb", 1e12],
]);
const SECONDS = new Map([
  ["s", 1],
  ["sec", 1],
  ["m", 60],
  ["min", 60],
  ["h", 3600],
  ["hr", 3600],
]);
const KEY_RE = /^(-?)([a-zA-Z]+)(>=|<=|:|>|<)(.*)$/s;
const AMOUNT_RE = /^(\d+(?:\.\d+)?)([a-z]+)?$/i;
const PAST_DURATION_RE = /^-P(?:\d+[DWMY])+$/i;
const CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BOOLEAN_WORDS = new Set(["AND", "OR", "NOT", "||"]);
const PRESET_DATES = new Set(DATE_PRESETS.map((preset) => preset.iso));

/** `size>10mb` and `duration<3m` read as bytes and seconds, the units the filters store. */
function withUnits(token: string): string {
  const match = KEY_RE.exec(token);
  if (!match) return token;
  const [, sign = "", key = "", op = "", value = ""] = match;
  const lower = key.toLowerCase();
  const units = SIZE_KEYS.has(lower)
    ? BYTES
    : DURATION_KEYS.has(lower)
      ? SECONDS
      : null;
  if (!units) return token;
  const convert = (part: string): string | null => {
    if (part === "") return "";
    const amount = AMOUNT_RE.exec(part.trim());
    if (!amount) return null;
    const factor = amount[2] ? units.get(amount[2].toLowerCase()) : 1;
    if (factor === undefined) return null;
    return String(Math.round(Number(amount[1]) * factor));
  };
  const parts = value.split("..").map(convert);
  if (parts.some((part) => part === null)) return token;
  return `${sign}${key}${op}${parts.join("..")}`;
}

function rawValueCount(token: string): number {
  const value = KEY_RE.exec(token)?.[4] ?? "";
  return value.split(",").filter((part) => part.trim().length > 0).length;
}

function listOf(value: PredicateValue): Array<PredicateValue> {
  return isPredicateList(value) ? [...value] : [value];
}

const Text = z.string();
const Amount = z.number().finite().nonnegative();

/** Maps a typed choice to the preset the Filter menu would store, matching by value, id or label. */
function presetValue(field: FieldId, value: PredicateValue): string | null {
  const text = Text.safeParse(value);
  if (!text.success) return null;
  const needle = text.data.toLowerCase();
  const preset = FIELD_META[field].presets?.find(
    (candidate) =>
      String(candidate.value).toLowerCase() === needle ||
      candidate.id.toLowerCase() === needle ||
      candidate.label.toLowerCase() === needle,
  );
  return preset ? String(preset.value) : null;
}

function validDate(value: PredicateValue): boolean {
  const text = Text.safeParse(value);
  if (!text.success) return false;
  if (PRESET_DATES.has(text.data) || PAST_DURATION_RE.test(text.data)) {
    return true;
  }
  if (!CALENDAR_DATE_RE.test(text.data)) return false;
  const at = new Date(`${text.data}T00:00:00Z`);
  return (
    Number.isFinite(at.getTime()) && at.toISOString().slice(0, 10) === text.data
  );
}

function validAmount(field: FieldId, value: PredicateValue): boolean {
  const amount = Amount.safeParse(value);
  if (!amount.success) return false;
  return field !== "rating" || (Number.isInteger(value) && amount.data <= 5);
}

/** Returns the predicate a complete token stands for, or null when it must stay keyword text. */
export function typedFilterFor(token: string): Predicate | null {
  if (/["()]/.test(token)) return null;
  const parsed = parseSearchInput(withUnits(token));
  const [predicate] = parsed.predicates;
  if (!predicate || parsed.predicates.length !== 1 || parsed.text !== "") {
    return null;
  }
  const { field } = predicate;
  if (!TYPED_FIELDS.has(field)) return null;
  const type = FIELD_META[field].type;
  const negated = token.startsWith("-");
  if (negated && !["enum", "stringArray", "boolean"].includes(type)) {
    return null;
  }
  const values = listOf(predicate.value);
  switch (type) {
    case "enum":
    case "stringArray": {
      const canonical = values.map((value) => presetValue(field, value));
      if (canonical.length !== rawValueCount(token)) return null;
      const known = canonical.filter((value): value is string => !!value);
      if (known.length !== canonical.length) return null;
      if (type === "stringArray") return { ...predicate, value: known };
      return known.length === 1
        ? { ...predicate, value: known[0] ?? "" }
        : { ...predicate, value: known };
    }
    case "number": {
      if (!values.every((value) => validAmount(field, value))) return null;
      if (predicate.operator !== "between") return predicate;
      const [lo, hi] = values;
      return Amount.safeParse(lo).success &&
        Amount.safeParse(hi).success &&
        Number(lo) <= Number(hi) &&
        !/\.\.$|:\.\./.test(token)
        ? predicate
        : null;
    }
    case "date":
      return values.every(validDate) ? predicate : null;
    case "color":
    case "boolean":
      return predicate;
    default:
      return null;
  }
}

interface Span {
  text: string;
  start: number;
  end: number;
  /** Inside parentheses, where removing the token would change the boolean query around it. */
  grouped: boolean;
}

/** Splits on whitespace outside quotes, so a quoted phrase is one span that never converts. */
function spans(input: string): Array<Span> {
  const found: Array<Span> = [];
  let depth = 0;
  let index = 0;
  while (index < input.length) {
    while (index < input.length && /\s/.test(input[index] ?? "")) index += 1;
    if (index >= input.length) break;
    const start = index;
    const startDepth = depth;
    let quoted = false;
    while (index < input.length) {
      const char = input[index] ?? "";
      if (char === '"') quoted = !quoted;
      else if (!quoted && char === "(") depth += 1;
      else if (!quoted && char === ")") depth = Math.max(0, depth - 1);
      else if (!quoted && /\s/.test(char)) break;
      index += 1;
    }
    found.push({
      text: input.slice(start, index),
      start,
      end: index,
      grouped: startDepth > 0 || depth > 0,
    });
  }
  return found;
}

export interface TypedFilterExtraction {
  predicates: Array<Predicate>;
  /** The search text without the converted tokens. */
  text: string;
  /** Where the caret lands once the tokens are gone, or null when it had none. */
  caret: number | null;
}

/**
 * Pulls complete filter tokens out of the search text. A token is complete once whitespace
 * follows it and the caret has left it, or always when `all` is set (Enter, paste, inserted text).
 */
export function extractTypedFilters(
  input: string,
  { caret = null, all = false }: { caret?: number | null; all?: boolean } = {},
): TypedFilterExtraction | null {
  const tokens = spans(input);
  const predicates: Array<Predicate> = [];
  const cuts: Array<[number, number]> = [];
  for (const [index, token] of tokens.entries()) {
    const before = tokens[index - 1]?.text;
    const after = tokens[index + 1]?.text;
    if (
      token.grouped ||
      (before !== undefined && BOOLEAN_WORDS.has(before)) ||
      (after !== undefined && BOOLEAN_WORDS.has(after) && after !== "NOT")
    ) {
      continue;
    }
    const followed = /\s/.test(input[token.end] ?? "");
    const editing =
      caret !== null && caret >= token.start && caret <= token.end;
    if (!all && (!followed || editing)) continue;
    const predicate = typedFilterFor(token.text);
    if (!predicate) continue;
    predicates.push(predicate);
    let start = token.start;
    let end = token.end;
    if (followed) {
      while (/\s/.test(input[end] ?? "")) end += 1;
    } else {
      while (start > 0 && /\s/.test(input[start - 1] ?? "")) start -= 1;
    }
    cuts.push([start, end]);
  }
  if (predicates.length === 0) return null;
  let text = "";
  let from = 0;
  let removedBeforeCaret = 0;
  for (const [start, end] of cuts) {
    text += input.slice(from, start);
    if (caret !== null) {
      removedBeforeCaret += Math.max(0, Math.min(caret, end) - start);
    }
    from = end;
  }
  text += input.slice(from);
  return {
    predicates,
    text,
    caret:
      caret === null
        ? null
        : Math.min(text.length, Math.max(0, caret - removedBeforeCaret)),
  };
}

type ChoiceSide = "include" | "exclude";

function choiceSide(row: Predicate): ChoiceSide | null {
  if (row.negate) return null;
  if (["eq", "in", "some", "every"].includes(row.operator)) return "include";
  if (["neq", "nin", "none"].includes(row.operator)) return "exclude";
  return null;
}

const Choice = z.union([z.string(), z.number()]);

function choices(value: PredicateValue): Array<string | number> {
  return listOf(value).flatMap((item) => {
    const parsed = Choice.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Folds one typed choice into the field's chip the way the Filter menu does: one row per side. */
function mergeChoice(
  rows: Array<Predicate>,
  predicate: Predicate,
  side: ChoiceSide,
): Array<Predicate> {
  const { field } = predicate;
  const array = FIELD_META[field].type === "stringArray";
  const existing = rows.find(
    (row) => row.field === field && choiceSide(row) === side,
  );
  const values = [
    ...(existing ? choices(existing.value) : []),
    ...choices(predicate.value),
  ].filter((value, index, all) => all.indexOf(value) === index);
  const operator = array
    ? side === "exclude"
      ? "none"
      : existing?.operator === "every"
        ? "every"
        : "some"
    : side === "exclude"
      ? values.length === 1
        ? "neq"
        : "nin"
      : values.length === 1
        ? "eq"
        : "in";
  const value = array || values.length > 1 ? values : values[0];
  if (value === undefined) return rows;
  const merged: Predicate = { field, operator, value };
  return existing
    ? rows.map((row) => (row === existing ? merged : row))
    : [...rows, merged];
}

/** Applies typed filters to the current rows: choices join the field's chip, anything else replaces it. */
export function mergeTypedFilters(
  rows: ReadonlyArray<Predicate>,
  predicates: ReadonlyArray<Predicate>,
): Array<Predicate> {
  let next = [...rows];
  for (const predicate of predicates) {
    const type = FIELD_META[predicate.field].type;
    const side =
      type === "enum" || type === "stringArray" ? choiceSide(predicate) : null;
    next = side
      ? mergeChoice(next, predicate, side)
      : [...next.filter((row) => row.field !== predicate.field), predicate];
  }
  return next;
}
