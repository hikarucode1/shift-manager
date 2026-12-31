/**
 * 新年のおみくじ (2026/12/31 本人の要望)。
 *
 * - 講師は 1 人 1 年に 1 回だけ引ける (結果は DB に残り、別の端末でも引き直せない)
 * - 引けるのは 1/1〜1/7 (JST、松の内)
 * - 凶は入れない (職場のアプリなので、引いて嫌な気分になる結果は出さない)
 */

export const OMIKUJI_RESULTS = [
  {
    fortune: "大吉",
    weight: 15,
    message:
      "何をやってもうまくいく年。気になっていたことに挑戦するなら今です。",
  },
  {
    fortune: "中吉",
    weight: 20,
    message: "積み重ねが実を結ぶ年。いつもの授業の準備がいちばんの近道です。",
  },
  {
    fortune: "小吉",
    weight: 20,
    message:
      "小さな「できた」が続く年。生徒の成長をいちばん近くで見られそうです。",
  },
  {
    fortune: "吉",
    weight: 25,
    message: "穏やかに進む年。困ったときは早めに周りへ相談すると吉。",
  },
  {
    fortune: "末吉",
    weight: 20,
    message: "後半に向けて運が上がる年。焦らず一歩ずつで大丈夫です。",
  },
] as const;

export type OmikujiFortune = (typeof OMIKUJI_RESULTS)[number]["fortune"];

/** JST の日付 (YYYY-MM-DD) が引ける期間 (1/1〜1/7) か */
export function isOmikujiPeriod(jstDate: string): boolean {
  const [, m, d] = jstDate.split("-").map(Number);
  return m === 1 && d >= 1 && d <= 7;
}

/** JST の日付から年 (1 人 1 年 1 回の「年」) */
export function omikujiYear(jstDate: string): number {
  return Number(jstDate.slice(0, 4));
}

/** 重みつきで 1 つ選ぶ。rand は 0 以上 1 未満 (テストで固定できるように外から渡す) */
export function pickOmikuji(rand: number): OmikujiFortune {
  const total = OMIKUJI_RESULTS.reduce((s, r) => s + r.weight, 0);
  let x = rand * total;
  for (const r of OMIKUJI_RESULTS) {
    if (x < r.weight) return r.fortune;
    x -= r.weight;
  }
  return OMIKUJI_RESULTS[OMIKUJI_RESULTS.length - 1].fortune;
}

export function omikujiMessage(fortune: string): string {
  return OMIKUJI_RESULTS.find((r) => r.fortune === fortune)?.message ?? "";
}
