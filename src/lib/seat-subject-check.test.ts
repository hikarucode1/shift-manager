import { describe, expect, it } from "vitest";
import {
  findSubjectMismatches,
  isOutsideTeachable,
  teachableKeysFor,
} from "./seat-subject-check";

describe("teachableKeysFor", () => {
  it("全角のローマ数字もそろえて読む", () => {
    expect(teachableKeysFor("数Ⅰ")).toEqual(["hs_math1a"]);
    expect(teachableKeysFor("数Ⅲ")).toEqual(["hs_math3"]);
  });
  it("知らない教科は null", () => {
    expect(teachableKeysFor("算")).toBeNull();
    expect(teachableKeysFor("他")).toBeNull();
  });
});

describe("isOutsideTeachable", () => {
  it("「英」は中学か高校の英語のどちらかがあれば担当内", () => {
    expect(isOutsideTeachable("英", ["hs_en"])).toBe(false);
    expect(isOutsideTeachable("英", ["jh_en"])).toBe(false);
    expect(isOutsideTeachable("英", ["jh_math"])).toBe(true);
  });
  it("担当科目が未登録の講師と、知らない教科は確かめない", () => {
    expect(isOutsideTeachable("英", [])).toBe(false);
    expect(isOutsideTeachable("他", ["jh_math"])).toBe(false);
  });
  it("物理だけの講師に化学は担当外", () => {
    expect(isOutsideTeachable("化学", ["hs_phys"])).toBe(true);
    expect(isOutsideTeachable("物理", ["hs_phys_basic"])).toBe(false);
  });
});

describe("findSubjectMismatches", () => {
  const parsed = {
    days: [
      {
        date: "2026-12-07",
        weekday: "mon" as const,
        isHoliday: false,
        slots: [
          {
            slotNumber: 6,
            label: "6限",
            startTime: "17:00",
            endTime: "18:20",
            groupTraining: false,
            assignments: [
              {
                seatNumber: "1",
                teacherName: "山田",
                isTraining: false,
                students: [
                  { name: "生徒A", subject: "英", isTrial: false },
                  { name: "生徒B", subject: "化学", isTrial: false },
                ],
              },
              {
                seatNumber: "2",
                teacherName: "未対応の人",
                isTraining: false,
                students: [{ name: "生徒C", subject: "化学", isTrial: false }],
              },
            ],
          },
        ],
      },
    ],
  };
  it("対応付けた講師の担当外のコマだけを出す", () => {
    expect(
      findSubjectMismatches(
        parsed,
        { 山田: "t1", 未対応の人: "" },
        new Map([["t1", ["hs_en"]]]),
      ),
    ).toEqual([
      {
        teacherName: "山田",
        date: "2026-12-07",
        slotLabel: "6限",
        studentName: "生徒B",
        subject: "化学",
      },
    ]);
  });
});
