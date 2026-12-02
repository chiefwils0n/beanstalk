import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALL_REPORTS, REPORT_SECTIONS } from "../src/lib/reportCatalog";

describe("report catalog", () => {
  it("lists every report once", () => {
    const hrefs = ALL_REPORTS.map((r) => r.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(new Set(ALL_REPORTS.map((r) => r.title)).size).toBe(hrefs.length);
  });

  it("only links to report pages that exist", () => {
    for (const report of ALL_REPORTS) {
      expect(existsSync(`src/app${report.href}/page.tsx`), report.href).toBe(true);
    }
  });

  it("gives every section a unique anchor id", () => {
    const ids = REPORT_SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
