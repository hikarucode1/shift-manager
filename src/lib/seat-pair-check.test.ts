import { describe, expect, it } from "vitest";
import { findSplitPairs } from "./seat-pair-check";

type Row = [teacher: string, student: string, subject: string];

function day(date: string, slots: Record<number, Row[]>) {
  return {
    date,
    weekday: "mon" as const,
    isHoliday: false,
    slots: Object.entries(slots).map(([n, rows]) => ({
      slotNumber: Number(n),
      label: `${n}限`,
      startTime: "",
      endTime: "",
      groupTraining: false,
      assignments: rows.map(([teacherName, name, subject]) => ({
        seatNumber: null,
        teacherName,
        isTraining: false,
        students: [{ name, subject, isTrial: false }],
      })),
    })),
  };
}

describe("findSplitPairs", () => {
  it("同じ生徒・同じ教科の続きのコマで講師が違うと注意を出す", () => {
    const parsed = {
      days: [
        day("2026-12-14", {
          6: [["山田", "生徒A", "英"]],
          7: [["高橋", "生徒A", "英"]],
        }),
      ],
    };
    expect(findSplitPairs(parsed)).toEqual([
      {
        date: "2026-12-14",
        studentName: "生徒A",
        subject: "英",
        firstSlotLabel: "6限",
        firstTeacherName: "山田",
        secondSlotLabel: "7限",
        secondTeacherName: "高橋",
      },
    ]);
  });

  it("同じ講師が続けて持っていれば何も出さない", () => {
    const parsed = {
      days: [
        day("2026-12-14", {
          6: [["山田", "生徒A", "英"]],
          7: [["山田", "生徒A", "英"]],
        }),
      ],
    };
    expect(findSplitPairs(parsed)).toEqual([]);
  });

  it("教科が違う・コマが離れている・日が違うときは出さない", () => {
    const parsed = {
      days: [
        day("2026-12-14", {
          5: [["山田", "生徒A", "英"]],
          6: [["高橋", "生徒A", "数"]],
          8: [["伊藤", "生徒A", "数"]],
        }),
        day("2026-12-15", { 1: [["伊藤", "生徒A", "英"]] }),
      ],
    };
    expect(findSplitPairs(parsed)).toEqual([]);
  });
});
