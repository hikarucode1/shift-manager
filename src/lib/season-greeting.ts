/**
 * 年末年始の挨拶 (2026/12/31 本人の要望)。講師・教室長のホームの一番上に出す。
 *
 * - 年末 (12/31): 「今年もお疲れさまでした」+ 夜空と流れ星
 * - 年始 (1/1〜1/3): 「あけましておめでとうございます」+ 紅白の紙吹雪
 */
export type SeasonGreetingKind = "year-end" | "new-year";

/** JST の日付 (YYYY-MM-DD) から、出す挨拶。期間外は null */
export function seasonGreetingKind(jstDate: string): SeasonGreetingKind | null {
  const [, m, d] = jstDate.split("-").map(Number);
  if (m === 12 && d === 31) return "year-end";
  if (m === 1 && d >= 1 && d <= 3) return "new-year";
  return null;
}
