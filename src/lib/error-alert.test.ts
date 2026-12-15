import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const sendMock = vi.fn(async () => ({ sent: true as const }));
vi.mock("@/lib/send-mail", () => ({ sendDeveloperMail: sendMock }));
const { notifyServerError, buildErrorMail, resetErrorAlertState } = await import("./error-alert");

const input = {
  error: Object.assign(new Error("boom"), { digest: "123abc" }),
  path: "/admin/shifts?token=secret",
  method: "GET",
  routePath: "/admin/shifts",
  routeType: "render",
};
const t0 = new Date("2026-12-15T05:00:00Z");
const after = (min: number) => new Date(t0.getTime() + min * 60 * 1000);

describe("notifyServerError", () => {
  beforeEach(() => {
    resetErrorAlertState();
    sendMock.mockClear();
    vi.stubEnv("VERCEL_ENV", "production");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("本番ならメールを送る", async () => {
    await notifyServerError(input, t0);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it("本番以外 (プレビュー・ローカル) では送らない", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    await notifyServerError(input, t0);
    vi.stubEnv("VERCEL_ENV", "");
    await notifyServerError(input, t0);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("同じエラーは 10 分に 1 通まで", async () => {
    await notifyServerError(input, t0);
    await notifyServerError(input, after(9));
    expect(sendMock).toHaveBeenCalledTimes(1);
    await notifyServerError(input, after(10));
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it("違う画面のエラーは別に送る", async () => {
    await notifyServerError(input, t0);
    await notifyServerError({ ...input, routePath: "/tutor" }, t0);
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it("全体で 1 日に 30 通まで", async () => {
    for (let i = 0; i < 35; i++) {
      await notifyServerError({ ...input, error: new Error(`e${i}`) }, after(1));
    }
    expect(sendMock).toHaveBeenCalledTimes(30);
    await notifyServerError({ ...input, error: new Error("next day") }, after(24 * 60 + 1));
    expect(sendMock).toHaveBeenCalledTimes(31);
  });
});

describe("buildErrorMail", () => {
  it("画面・メッセージ・digest・日本時間が入り、URL の ? 以降は入らない", () => {
    const mail = buildErrorMail(input, t0);
    expect(mail.subject).toBe("[shift-manager] エラー: /admin/shifts boom");
    expect(mail.text).toContain("画面: GET /admin/shifts (/admin/shifts, render)");
    expect(mail.text).toContain("digest: 123abc");
    expect(mail.text).toContain("2026/12/15 14:00:00");
    expect(mail.text).not.toContain("secret");
  });

  it("Error 以外が投げられても文字にして送る", () => {
    const mail = buildErrorMail({ ...input, error: "just a string" }, t0);
    expect(mail.text).toContain("メッセージ: just a string");
  });
});
