import type { Instrumentation } from "next";

/**
 * サーバでエラーが出たときに Next.js が呼ぶ。本番なら開発者にメールで知らせる
 * (src/lib/error-alert.ts)。メール送信は Node.js のときだけ読み込む
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { notifyServerError } = await import("@/lib/error-alert");
    await notifyServerError({
      error,
      path: request.path,
      method: request.method,
      routePath: context.routePath,
      routeType: context.routeType,
    });
  } catch (e) {
    // 知らせる仕組み自体のエラーで、元のエラー処理を邪魔しない
    console.error("[error-alert] failed", e);
  }
};
