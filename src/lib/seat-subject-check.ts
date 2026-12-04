import type { ParsedShiftCsv } from "@/lib/shift-csv-parser";

/**
 * 座席表の教科 (例: 「英」「数Ⅰ」「物理」) が、講師の担当できる科目
 * (`tutor-subjects.ts` の key) のどれに当たるか。
 *
 * 生徒に学年の情報が無いので、「英」は中学の英語でも高校の英語でもよい、
 * のように「当てはまる科目のどれか 1 つ」を登録していれば担当内とみなす。
 * 知らない教科 (「算」「他」など、担当科目の選択肢に無いもの) は null を返し、
 * 確かめない (分からないものを担当外と言うと、注意が無視される訓練になる)。
 */
const MATH_ALL = ["jh_math", "hs_math1a", "hs_math2bc", "hs_stats", "hs_math3"];
const JA_ALL = ["jh_ja", "hs_gendai", "hs_kobun", "hs_kanbun", "hs_essay"];
const SCI_HS = [
  "hs_phys_basic",
  "hs_phys",
  "hs_chem_basic",
  "hs_chem",
  "hs_bio_basic",
  "hs_bio",
  "hs_earth_basic",
  "hs_earth",
];
const SOC_HS = ["hs_ethics", "hs_politics", "hs_jhist", "hs_whist", "hs_geo"];

const SUBJECT_KEYS: Record<string, string[]> = {
  英: ["jh_en", "hs_en"],
  英語: ["jh_en", "hs_en"],
  数: MATH_ALL,
  数学: MATH_ALL,
  数I: ["hs_math1a"],
  数A: ["hs_math1a"],
  数IA: ["hs_math1a"],
  数II: ["hs_math2bc"],
  数B: ["hs_math2bc", "hs_stats"],
  数C: ["hs_math2bc"],
  数IIB: ["hs_math2bc"],
  数IIBC: ["hs_math2bc"],
  数III: ["hs_math3"],
  国: JA_ALL,
  国語: JA_ALL,
  現文: ["hs_gendai"],
  現代文: ["hs_gendai"],
  古典: ["hs_kobun", "hs_kanbun"],
  古文: ["hs_kobun"],
  漢文: ["hs_kanbun"],
  小論: ["hs_essay"],
  小論文: ["hs_essay"],
  理: ["jh_sci", ...SCI_HS],
  理科: ["jh_sci", ...SCI_HS],
  物理: ["hs_phys", "hs_phys_basic"],
  物基: ["hs_phys_basic", "hs_phys"],
  物理基礎: ["hs_phys_basic", "hs_phys"],
  化学: ["hs_chem", "hs_chem_basic"],
  化基: ["hs_chem_basic", "hs_chem"],
  化学基礎: ["hs_chem_basic", "hs_chem"],
  生物: ["hs_bio", "hs_bio_basic"],
  生基: ["hs_bio_basic", "hs_bio"],
  生物基礎: ["hs_bio_basic", "hs_bio"],
  地学: ["hs_earth", "hs_earth_basic"],
  地基: ["hs_earth_basic", "hs_earth"],
  地学基礎: ["hs_earth_basic", "hs_earth"],
  社: ["jh_soc", ...SOC_HS],
  社会: ["jh_soc", ...SOC_HS],
  倫理: ["hs_ethics"],
  政経: ["hs_politics"],
  日本史: ["hs_jhist"],
  日史: ["hs_jhist"],
  世界史: ["hs_whist"],
  世史: ["hs_whist"],
  地理: ["hs_geo"],
  情報: ["hs_info"],
};

/** 全角英数とローマ数字 (Ⅰ Ⅱ Ⅲ) をそろえ、空白を落とす */
function normalizeCode(code: string): string {
  return code
    .normalize("NFKC")
    .replace(/\s/g, "")
    .toUpperCase();
}

/** 座席表の教科に当たる科目 key。知らない教科は null (確かめない) */
export function teachableKeysFor(seatSubject: string): string[] | null {
  return SUBJECT_KEYS[normalizeCode(seatSubject)] ?? null;
}

/**
 * 担当外かどうか。担当科目を 1 つも登録していない講師と、知らない教科は
 * 確かめない (false)。
 */
export function isOutsideTeachable(
  seatSubject: string,
  teachable: readonly string[],
): boolean {
  if (teachable.length === 0) return false;
  const keys = teachableKeysFor(seatSubject);
  if (!keys) return false;
  return !keys.some((k) => teachable.includes(k));
}

export type SubjectMismatch = {
  teacherName: string;
  date: string;
  slotLabel: string;
  studentName: string;
  subject: string;
};

/** 取り込む座席表のうち、講師の担当科目に無い教科のコマ */
export function findSubjectMismatches(
  parsed: Pick<ParsedShiftCsv, "days">,
  /** 座席表の講師名 → 講師 id ("" は未対応) */
  mappings: Record<string, string>,
  teachableById: ReadonlyMap<string, readonly string[]>,
): SubjectMismatch[] {
  const out: SubjectMismatch[] = [];
  for (const day of parsed.days) {
    for (const slot of day.slots) {
      for (const a of slot.assignments) {
        const tutorId = mappings[a.teacherName];
        if (!tutorId) continue;
        const teachable = teachableById.get(tutorId) ?? [];
        for (const st of a.students) {
          if (!st.subject) continue;
          if (isOutsideTeachable(st.subject, teachable)) {
            out.push({
              teacherName: a.teacherName,
              date: day.date,
              slotLabel: slot.label,
              studentName: st.name,
              subject: st.subject,
            });
          }
        }
      }
    }
  }
  return out;
}
