import "server-only";
import { sendDeveloperMail } from "@/lib/send-mail";

/**
 * 本番のサーバでエラーが出たら、開発者にメールで知らせる。
 * instrumentation.ts の onRequestError から呼ぶ。送り先は問い合わせと同じ
 * (RESEND_API_KEY / INQUIRY_TO_EMAIL、src/lib/send-mail.ts)。
 *
 * - 本番 (VERCEL_ENV=production) だけ送る。プレビューやローカルでは送らない
 * - 同じエラー (同じ画面 + 同じメッセージ) は 10 分に 1 通まで
 * - 全体で 1 日 (24 時間) に 30 通まで。エラーが大量に出てもメールで埋まらず、
 *   Resend の無料枠 (1 日 100 通) を問い合わせメールの分まで使い切らないように
 * 数はサーバのインスタンスごとに数える。厳密でなくてよく、気づければ十分
 */

const SAME_ERROR_INTERVAL_MS = 10 * 60 * 1000;
const DAILY_LIMIT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const lastSentAt = new Map<string, number>();
let dayStart = 0;
let sentToday = 0;

export type ErrorAlertInput = {
  error: unknown;
  path: string;
  method: string;
  routePath: string;
  routeType: string;
};

/** 送るかどうか。送るときは数を進める */
export function shouldSend(key: string, now: number): boolean {
  if (now - dayStart >= DAY_MS) {
    dayStart = now;
    sentToday = 0;
    lastSentAt.clear(); // 1 日ごとに捨てて、溜まり続けないようにする
  }
  if (sentToday >= DAILY_LIMIT) return false;
  const last = lastSentAt.get(key);
  if (last !== undefined && now - last < SAME_ERROR_INTERVAL_MS) return false;
  lastSentAt.set(key, now);
  sentToday += 1;
  return true;
}

/** テスト用: 数をリセットする */
export function resetErrorAlertState(): void {
  lastSentAt.clear();
  dayStart = 0;
  sentToday = 0;
}

export function buildErrorMail(input: ErrorAlertInput, now: Date) {
  const err = input.error instanceof Error ? input.error : new Error(String(input.error));
  const digest = (input.error as { digest?: unknown } | null)?.digest;
  // スタックは先頭だけ。ヘッダー (Cookie など)・入力値・URL の ? 以降はメールに入れない
  const stack = (err.stack ?? "").split("\n").slice(0, 8).join("\n");
  const time = now.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
  return {
    subject: `[shift-manager] エラー: ${input.routePath} ${err.message}`.slice(0, 150),
    text: [
      "本番でエラーが出ました。",
      "",
      `日時: ${time}`,
      `画面: ${input.method} ${input.path.split("?")[0]} (${input.routePath}, ${input.routeType})`,
      `メッセージ: ${err.message}`,
      ...(typeof digest === "string" ? [`digest: ${digest} (Vercel のログでこの値を検索)`] : []),
      "",
      stack,
      "",
      "同じエラーは 10 分に 1 通、全体で 1 日に 30 通までしか送りません。",
      "詳しくは Vercel の Logs を見てください。",
    ].join("\n"),
  };
}

export async function notifyServerError(input: ErrorAlertInput, now = new Date()): Promise<void> {
  if (process.env.VERCEL_ENV !== "production") return;
  const message = input.error instanceof Error ? input.error.message : String(input.error);
  if (!shouldSend(`${input.routePath}\n${message}`, now.getTime())) return;
  // 失敗しても例外は投げない (sendDeveloperMail が結果で返す)
  await sendDeveloperMail(buildErrorMail(input, now));
}
