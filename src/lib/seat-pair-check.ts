import type { ParsedShiftCsv } from "@/lib/shift-csv-parser";

/**
 * 同じ生徒・同じ教科を 2 コマ続けるときは、同じ講師が続けて持つ決まり
 * (2026/12/12 本人)。座席表を組むときに、続きのコマだけ別の講師に
 * なってしまうミスがときどきあるので、取り込むときに注意を出す。
 *
 * 座席表は教室で決まった予定なので、止めずに注意だけ出す。
 */
export type SplitPair = {
  date: string;
  studentName: string;
  subject: string;
  firstSlotLabel: string;
  firstTeacherName: string;
  secondSlotLabel: string;
  secondTeacherName: string;
};

/** 取り込む座席表のうち、続きのコマで講師が変わっている生徒・教科 */
export function findSplitPairs(
  parsed: Pick<ParsedShiftCsv, "days">,
): SplitPair[] {
  const out: SplitPair[] = [];
  for (const day of parsed.days) {
    // コマ番号 → そのコマの「生徒|教科 → 講師名」
    const bySlot = new Map<number, Map<string, string>>();
    for (const slot of day.slots) {
      const m = new Map<string, string>();
      for (const a of slot.assignments) {
        for (const st of a.students) {
          if (!st.subject) continue;
          m.set(`${st.name}|${st.subject}`, a.teacherName);
        }
      }
      bySlot.set(slot.slotNumber, m);
    }

    for (const slot of day.slots) {
      const next = day.slots.find((s) => s.slotNumber === slot.slotNumber + 1);
      if (!next) continue;
      const nextMap = bySlot.get(next.slotNumber)!;
      for (const [key, teacher] of bySlot.get(slot.slotNumber)!) {
        const nextTeacher = nextMap.get(key);
        if (nextTeacher === undefined || nextTeacher === teacher) continue;
        const [studentName, subject] = key.split("|");
        out.push({
          date: day.date,
          studentName,
          subject,
          firstSlotLabel: slot.label,
          firstTeacherName: teacher,
          secondSlotLabel: next.label,
          secondTeacherName: nextTeacher,
        });
      }
    }
  }
  return out;
}
