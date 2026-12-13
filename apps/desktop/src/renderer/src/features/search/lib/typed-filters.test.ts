import { describe, expect, it } from "vitest";
import {
  extractTypedFilters,
  mergeTypedFilters,
  typedFilterFor,
} from "./typed-filters";

describe("typedFilterFor", () => {
  it("turns filter fields with valid values into the Filter menu's predicates", () => {
    expect(typedFilterFor("type:video")).toEqual({
      field: "type",
      operator: "eq",
      value: "video",
    });
    expect(typedFilterFor("type:Image,VIDEO")).toEqual({
      field: "type",
      operator: "in",
      value: ["image", "video"],
    });
    expect(typedFilterFor("kind:website")).toEqual({
      field: "type",
      operator: "eq",
      value: "link",
    });
    expect(typedFilterFor("color:blue")).toEqual({
      field: "color",
      operator: "near",
      value: "#2b76e7",
    });
    expect(typedFilterFor("saved:past-month")).toEqual({
      field: "savedAt",
      operator: "gte",
      value: "-P1M",
    });
    expect(typedFilterFor("saved:2026-01-01..2026-02-01")).toEqual({
      field: "savedAt",
      operator: "between",
      value: ["2026-01-01", "2026-02-01"],
    });
    expect(typedFilterFor("rating>=4")).toEqual({
      field: "rating",
      operator: "gte",
      value: 4,
    });
    expect(typedFilterFor("fav:yes")).toEqual({
      field: "favorite",
      operator: "eq",
      value: true,
    });
    expect(typedFilterFor("-type:audio")).toEqual({
      field: "type",
      operator: "neq",
      value: "audio",
    });
    expect(typedFilterFor("list:liked")).toEqual({
      field: "list",
      operator: "some",
      value: ["liked"],
    });
  });

  it("reads sizes and durations with units", () => {
    expect(typedFilterFor("size>10mb")).toEqual({
      field: "fileSize",
      operator: "gt",
      value: 10_000_000,
    });
    expect(typedFilterFor("size:1kb..2.5mb")).toEqual({
      field: "fileSize",
      operator: "between",
      value: [1000, 2_500_000],
    });
    expect(typedFilterFor("duration<3m")).toEqual({
      field: "duration",
      operator: "lt",
      value: 180,
    });
  });

  it("leaves keyword-search prefixes to keyword search", () => {
    for (const token of [
      "title:harbour",
      "name:harbour",
      "tags:design",
      "tag:design",
      "url:example.com",
      "folder:inbox",
      "creator:ansel",
      "by:ansel",
      "notes:draft",
      "extension:png",
      "ext:png",
      "description:boat",
      "annotation:crop",
      "folder-description:trip",
      "source:youtube.com",
      "account:me",
    ]) {
      expect(typedFilterFor(token), token).toBeNull();
    }
  });

  it("keeps invalid values and unknown keys as text", () => {
    for (const token of [
      "type:",
      "type:vid",
      "type:video,banana",
      "color:blurple",
      "saved:yesterdayish",
      "saved:2026-13-45",
      "saved:..2026-01-01",
      "rating:7",
      "rating:-1",
      "size>lots",
      "size>10zb",
      "size:10mb..",
      "size:5..1",
      "fav:maybe",
      "list:banana",
      "-saved:past-week",
      "-color:red",
      "-rating:3",
      "harbour:video",
      'type:"video"',
      "(type:video",
      "type:video||cats",
    ]) {
      expect(typedFilterFor(token), token).toBeNull();
    }
  });
});

describe("extractTypedFilters", () => {
  it("converts a token once whitespace follows it", () => {
    expect(extractTypedFilters("type:video", { caret: 10 })).toBeNull();
    expect(extractTypedFilters("type:video ", { caret: 11 })).toEqual({
      predicates: [{ field: "type", operator: "eq", value: "video" }],
      text: "",
      caret: 0,
    });
    expect(
      extractTypedFilters("harbour type:video ", { caret: 19 }),
    ).toMatchObject({ text: "harbour ", caret: 8 });
  });

  it("waits while the caret is still inside the token", () => {
    expect(extractTypedFilters("type:video harbour", { caret: 4 })).toBeNull();
    expect(
      extractTypedFilters("type:video harbour", { caret: 18 }),
    ).toMatchObject({ text: "harbour", caret: 7 });
  });

  it("converts every complete token on Enter, paste or inserted text", () => {
    expect(
      extractTypedFilters("type:video color:blue saved:past-month harbour", {
        all: true,
      }),
    ).toEqual({
      predicates: [
        { field: "type", operator: "eq", value: "video" },
        { field: "color", operator: "near", value: "#2b76e7" },
        { field: "savedAt", operator: "gte", value: "-P1M" },
      ],
      text: "harbour",
      caret: null,
    });
    expect(
      extractTypedFilters("harbour type:video", { all: true }),
    ).toMatchObject({ text: "harbour" });
  });

  it("keeps the caret where it was when a token before it goes", () => {
    expect(
      extractTypedFilters("boat type:video harbour", { caret: 2 }),
    ).toMatchObject({ text: "boat harbour", caret: 2 });
  });

  it("never eats text inside quotes", () => {
    expect(
      extractTypedFilters('"type:video harbour" ', { all: true }),
    ).toBeNull();
    expect(
      extractTypedFilters('"harbour type:video and more', { all: true }),
    ).toBeNull();
    expect(
      extractTypedFilters('"boat" type:video ', { caret: 18 }),
    ).toMatchObject({ text: '"boat" ' });
  });

  it("leaves keyword prefixes and invalid tokens in place", () => {
    expect(
      extractTypedFilters("title:harbour tags:design type:banana ", {
        all: true,
      }),
    ).toBeNull();
    expect(
      extractTypedFilters("title:harbour type:video url:example.com", {
        all: true,
      }),
    ).toMatchObject({ text: "title:harbour url:example.com" });
  });

  it("does not pull a token out of a boolean query", () => {
    for (const input of [
      "(type:video OR harbour) ",
      "harbour OR type:video ",
      "type:video OR harbour ",
      "type:video || harbour ",
      "NOT type:video ",
      "harbour AND type:video ",
    ]) {
      expect(extractTypedFilters(input, { all: true }), input).toBeNull();
    }
    expect(
      extractTypedFilters("type:video NOT harbour", { all: true }),
    ).toMatchObject({ text: "NOT harbour" });
  });
});

describe("mergeTypedFilters", () => {
  it("adds a typed choice to the field's existing chip", () => {
    expect(
      mergeTypedFilters(
        [{ field: "type", operator: "eq", value: "image" }],
        [{ field: "type", operator: "eq", value: "video" }],
      ),
    ).toEqual([{ field: "type", operator: "in", value: ["image", "video"] }]);
    expect(
      mergeTypedFilters(
        [{ field: "type", operator: "eq", value: "video" }],
        [{ field: "type", operator: "eq", value: "video" }],
      ),
    ).toEqual([{ field: "type", operator: "eq", value: "video" }]);
    expect(
      mergeTypedFilters(
        [{ field: "list", operator: "every", value: ["liked"] }],
        [{ field: "list", operator: "some", value: ["bookmark"] }],
      ),
    ).toEqual([
      { field: "list", operator: "every", value: ["liked", "bookmark"] },
    ]);
  });

  it("keeps include and exclude choices apart", () => {
    expect(
      mergeTypedFilters(
        [{ field: "type", operator: "eq", value: "image" }],
        [{ field: "type", operator: "neq", value: "audio" }],
      ),
    ).toEqual([
      { field: "type", operator: "eq", value: "image" },
      { field: "type", operator: "neq", value: "audio" },
    ]);
  });

  it("replaces a ranged or single-value field and leaves others alone", () => {
    const tags = {
      field: "tags" as const,
      operator: "some" as const,
      value: ["x"],
    };
    expect(
      mergeTypedFilters(
        [tags, { field: "savedAt", operator: "gte", value: "-P1W" }],
        [{ field: "savedAt", operator: "gte", value: "-P1M" }],
      ),
    ).toEqual([tags, { field: "savedAt", operator: "gte", value: "-P1M" }]);
  });
});
