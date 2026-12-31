import { and, arrayContains, eq, isNull, sql } from "drizzle-orm";
import { requireRole } from "@/lib/auth";
import { db } from "@/db/client";
import { profiles } from "@/db/schema";
import { getAdminWeekSchedule } from "@/lib/admin-schedule";
import { getPendingAbsenceRequests } from "@/lib/absences";
import { getPendingSwapRequests } from "@/lib/swaps";
import { fetchActiveTutors } from "@/lib/upload-commit";
import { loadNotificationHealth } from "@/lib/notification-health-loader";
import { NotificationHealthCard } from "@/components/notification-health-card";
import { getHeatmapData, getHeatmapPeriods } from "@/lib/training-overview";
import { jstToday, weekOf } from "@/lib/week";
import { isBirthdayToday } from "@/lib/birthday";
import { BirthdayGreeting } from "@/components/birthday-greeting";
import { seasonGreetingKind } from "@/lib/season-greeting";
import { SeasonGreeting } from "@/components/season-greeting";
import { isOmikujiPeriod, omikujiYear } from "@/lib/omikuji";
import { listOmikujiDraws } from "@/lib/omikuji-db";
import { OmikujiAdminCard } from "@/components/omikuji-admin-card";
import {
  getProgressSheetUrl,
  getTutorManualUrl,
} from "@/lib/progress-sheet-db";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { RequestsPanel } from "./requests/requests-panel";
import { SwapRequestsPanel } from "./requests/swap-requests-panel";
import { ProgressSheetCard } from "./progress-sheet-card";

/** tutor ロールかつ auth 未連携・有効な講師の人数 (招待が必要な人数) */
async function countUnlinkedTutors(): Promise<number> {
  const row = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(profiles)
    .where(
      and(
        arrayContains(profiles.roles, ["tutor"]),
        isNull(profiles.authUserId),
        eq(profiles.isActive, true),
      ),
    );
  return row[0]?.c ?? 0;
}

function KpiCard({ label, value }: { label: string; value: string }) {
  return (
    <Card className="border-l-[3px] border-l-accent">
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-[28px] font-bold leading-none text-accent">
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

/** 誕生日の当日なら、教室長本人のダッシュボードにもお祝いを出す */
async function isMyBirthdayToday(profileId: string): Promise<boolean> {
  const [row] = await db
    .select({ month: profiles.birthdayMonth, day: profiles.birthdayDay })
    .from(profiles)
    .where(eq(profiles.id, profileId))
    .limit(1);
  return row !== undefined && isBirthdayToday(row, jstToday());
}

export default async function AdminHome() {
  const { profile } = await requireRole("admin");

  const week = weekOf();
  const periods = await getHeatmapPeriods();
  const today = jstToday();
  const omikujiOpen = isOmikujiPeriod(today);
  const seasonKind = seasonGreetingKind(today);
  const currentPeriod = periods[0] ?? null;

  const [
    schedule,
    pendingAbsences,
    pendingSwaps,
    unlinkedCount,
    heatmap,
    notificationHealth,
    activeTutors,
    progressSheetUrl,
    tutorManualUrl,
    birthday,
    omikujiDraws,
  ] = await Promise.all([
    getAdminWeekSchedule(week),
    getPendingAbsenceRequests(),
    getPendingSwapRequests(),
    countUnlinkedTutors(),
    currentPeriod ? getHeatmapData(currentPeriod.id) : Promise.resolve(null),
    loadNotificationHealth(),
    // #331: 欠勤を承認するときに選ぶ「代講を頼む相手」
    fetchActiveTutors(),
    // #339: 進行表 (スプレッドシート) の URL
    getProgressSheetUrl(),
    // 室長レビュー要望13: 講師マニュアル (スプレッドシート) の URL
    getTutorManualUrl(),
    isMyBirthdayToday(profile.id),
    // 新年のおみくじ (1/1〜1/7 だけ読む)
    omikujiOpen ? listOmikujiDraws(omikujiYear(today)) : null,
  ]);

  const pendingTotal = pendingAbsences.length + pendingSwaps.length;
  // 未定のコマ (座席表に名前だけ) は出勤が決まっていないので数えない
  // (講師ホームの「今週のコマ」と同じ決まり。室長レビュー要望9)
  const total = schedule.totalShiftCount - schedule.undecidedShiftCount;
  const absent = schedule.absentShiftCount - schedule.undecidedAbsentCount;
  const working = total - absent;
  const fulfillPct = total > 0 ? Math.round((working / total) * 100) : 0;

  return (
    <div className="space-y-6">
      {birthday && <BirthdayGreeting name={profile.displayName} />}
      {seasonKind && (
        <SeasonGreeting kind={seasonKind} name={profile.displayName} />
      )}
      {omikujiDraws && <OmikujiAdminCard draws={omikujiDraws} />}

      <div>
        <h1 className="text-2xl font-semibold">ダッシュボード</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          今週の稼働状況・未対応の申請をひと目で確認できます。
        </p>
      </div>

      {/* 上段: KPI 4 列 */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard label="今週の確定コマ" value={`${total}`} />
        <KpiCard label="未承認の申請" value={`${pendingTotal}`} />
        <KpiCard
          label="シフト希望 提出"
          value={
            heatmap
              ? `${heatmap.submittedTutorCount} / ${heatmap.totalTutorCount}`
              : "—"
          }
        />
        <KpiCard label="未連携の講師" value={`${unlinkedCount}`} />
        <NotificationHealthCard view={notificationHealth} />
      </div>

      {/* #339: 進行表を開く・URL を登録する */}
      <ProgressSheetCard url={progressSheetUrl} />
      {/* 室長レビュー要望13: 講師マニュアルを開く・URL を登録する */}
      <ProgressSheetCard kind="manual" url={tutorManualUrl} />

      {/* 下段: 左=承認待ち / 右=今週の充足状況 */}
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <h2 className="text-base font-semibold">承認待ちの申請</h2>
          {pendingTotal === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                未対応の申請はありません。
              </CardContent>
            </Card>
          ) : (
            <>
              {pendingSwaps.length > 0 && (
                <SwapRequestsPanel pending={pendingSwaps} />
              )}
              {pendingAbsences.length > 0 && (
                <RequestsPanel
                  pending={pendingAbsences}
                  tutors={activeTutors.map((t) => ({
                    id: t.id,
                    name: t.displayName,
                  }))}
                />
              )}
            </>
          )}
        </div>

        <div className="space-y-4">
          <h2 className="text-base font-semibold">今週の充足状況</h2>
          <Card>
            <CardContent className="space-y-4 p-4">
              {schedule.published ? (
                <>
                  <div>
                    <p className="text-[32px] font-bold leading-none text-accent">
                      {fulfillPct}%
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      確定コマのうち実働見込みの割合
                    </p>
                  </div>
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-valuenow={fulfillPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${fulfillPct}%` }}
                    />
                  </div>
                  <dl className="space-y-1.5 text-sm">
                    <Detail label="確定コマ" value={`${total} コマ`} />
                    <Detail
                      label="承認済み欠勤"
                      value={`${absent} コマ`}
                      emphasize={absent > 0}
                    />
                    <Detail label="実働見込み" value={`${working} コマ`} />
                  </dl>
                </>
              ) : (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  今週のシフトはまだ公開されていません。
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Detail({
  label,
  value,
  emphasize,
}: {
  label: string;
  value: string;
  emphasize?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("font-medium", emphasize && "text-destructive")}>
        {value}
      </dd>
    </div>
  );
}
