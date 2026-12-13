import { describe, expect, it } from "vitest";
import {
  SEARCHABLE_PDF_FILE,
  SEARCHABLE_PDF_KIND,
  inferKindFromFilename,
  isAuxiliaryKind,
  pickCardFile,
  primaryOriginalPath,
} from "./save-file-names";

describe("Circé searchable PDF copy", () => {
  const files = [
    { kind: SEARCHABLE_PDF_KIND, path: SEARCHABLE_PDF_FILE },
    { kind: "document", path: "statement.pdf" },
  ];

  it("is a derived file, so the original stays the Save's file", () => {
    expect(isAuxiliaryKind(SEARCHABLE_PDF_KIND)).toBe(true);
    expect(primaryOriginalPath(files)).toBe("statement.pdf");
    expect(pickCardFile(files)?.path).toBe("statement.pdf");
  });

  it("keeps its kind when a Library is read back from disk", () => {
    expect(inferKindFromFilename(SEARCHABLE_PDF_FILE)).toBe(
      SEARCHABLE_PDF_KIND,
    );
    expect(inferKindFromFilename("searchable.pdf")).toBe("other");
  });
});
