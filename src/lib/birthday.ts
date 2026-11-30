/**
 * 誕生日のお祝い (2026/11/30 本人の要望)。
 *
 * - 誕生日は月日だけを持つ (年は持たない)。登録するのは教室長
 * - 当日 (JST) は本人のホームにお祝いを出す。ほかの人には知らせない
 * - 2/29 生まれは、うるう年でない年は 2/28 に祝う
 */

/** 月ごとの最大日数 (2 月は 29 日まで登録できる) */
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function daysInMonth(month: number): number {
  return DAYS_IN_MONTH[month - 1] ?? 31;
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export type CheckedBirthday =
  | { ok: true; month: number | null; day: number | null }
  | { ok: false; error: string };

/**
 * 入力の確認。month と day が両方 null なら「登録を消す」。
 * 片方だけ・ありえない日付 (4/31 など) は弾く。
 */
export function checkBirthday(input: {
  month?: unknown;
  day?: unknown;
}): CheckedBirthday {
  const { month, day } = input;
  if (month === null && day === null) {
    return { ok: true, month: null, day: null };
  }
  if (
    typeof month !== "number" ||
    typeof day !== "number" ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return { ok: false, error: "月と日を両方選んでください。" };
  }
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(month)) {
    return { ok: false, error: "その日付はありません。" };
  }
  return { ok: true, month, day };
}

/** today (JST の YYYY-MM-DD) が誕生日か */
export function isBirthdayToday(
  birthday: { month: number | null; day: number | null },
  today: string,
): boolean {
  const { month, day } = birthday;
  if (month === null || day === null) return false;
  const [y, m, d] = today.split("-").map(Number);
  if (month === m && day === d) return true;
  // 2/29 生まれは、うるう年でない年は 2/28 に祝う
  return month === 2 && day === 29 && m === 2 && d === 28 && !isLeapYear(y);
}

/** 「3月5日」の形。未登録は null */
export function birthdayLabel(birthday: {
  month: number | null;
  day: number | null;
}): string | null {
  if (birthday.month === null || birthday.day === null) return null;
  return `${birthday.month}月${birthday.day}日`;
}
