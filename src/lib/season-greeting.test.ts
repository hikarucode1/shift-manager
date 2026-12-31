import { describe, expect, it } from "vitest";
import { seasonGreetingKind } from "./season-greeting";

describe("seasonGreetingKind", () => {
  it("12/31 は年末、1/1〜1/3 は年始、ほかは出さない", () => {
    expect(seasonGreetingKind("2026-12-30")).toBeNull();
    expect(seasonGreetingKind("2026-12-31")).toBe("year-end");
    expect(seasonGreetingKind("2027-01-01")).toBe("new-year");
    expect(seasonGreetingKind("2027-01-03")).toBe("new-year");
    expect(seasonGreetingKind("2027-01-04")).toBeNull();
  });
});
