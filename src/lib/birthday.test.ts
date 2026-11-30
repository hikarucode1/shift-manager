import { describe, expect, it } from "vitest";
import { birthdayLabel, checkBirthday, isBirthdayToday } from "./birthday";

describe("checkBirthday", () => {
  it("月と日がそろっていれば通す", () => {
    expect(checkBirthday({ month: 3, day: 5 })).toEqual({ ok: true, month: 3, day: 5 });
    expect(checkBirthday({ month: 2, day: 29 })).toEqual({ ok: true, month: 2, day: 29 });
  });
  it("両方 null は登録を消す", () => {
    expect(checkBirthday({ month: null, day: null })).toEqual({ ok: true, month: null, day: null });
  });
  it("片方だけ・数字でないものは弾く", () => {
    expect(checkBirthday({ month: 3, day: null }).ok).toBe(false);
    expect(checkBirthday({ month: null, day: 5 }).ok).toBe(false);
    expect(checkBirthday({ month: "3", day: 5 }).ok).toBe(false);
    expect(checkBirthday({ month: 3.5, day: 5 }).ok).toBe(false);
    expect(checkBirthday({}).ok).toBe(false);
  });
  it("ありえない日付は弾く", () => {
    expect(checkBirthday({ month: 4, day: 31 }).ok).toBe(false);
    expect(checkBirthday({ month: 2, day: 30 }).ok).toBe(false);
    expect(checkBirthday({ month: 13, day: 1 }).ok).toBe(false);
    expect(checkBirthday({ month: 0, day: 1 }).ok).toBe(false);
    expect(checkBirthday({ month: 1, day: 0 }).ok).toBe(false);
  });
});

describe("isBirthdayToday", () => {
  it("月日が一致する日だけ true", () => {
    expect(isBirthdayToday({ month: 11, day: 30 }, "2026-11-30")).toBe(true);
    expect(isBirthdayToday({ month: 11, day: 30 }, "2026-11-29")).toBe(false);
    expect(isBirthdayToday({ month: 12, day: 30 }, "2026-11-30")).toBe(false);
  });
  it("未登録は false", () => {
    expect(isBirthdayToday({ month: null, day: null }, "2026-11-30")).toBe(false);
  });
  it("2/29 生まれは、うるう年でない年は 2/28 に祝う", () => {
    const leapling = { month: 2, day: 29 };
    expect(isBirthdayToday(leapling, "2027-02-28")).toBe(true);
    expect(isBirthdayToday(leapling, "2028-02-28")).toBe(false);
    expect(isBirthdayToday(leapling, "2028-02-29")).toBe(true);
    expect(isBirthdayToday(leapling, "2100-02-28")).toBe(true);
    expect(isBirthdayToday({ month: 2, day: 28 }, "2027-02-28")).toBe(true);
  });
});

describe("birthdayLabel", () => {
  it("「3月5日」の形", () => {
    expect(birthdayLabel({ month: 3, day: 5 })).toBe("3月5日");
    expect(birthdayLabel({ month: null, day: null })).toBeNull();
  });
});
