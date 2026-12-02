import "server-only";
import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  isNotNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db/client";
import {
  profiles,
  shiftAssignments,
  swapApplications,
  swapDeclines,
  swapKindEnum,
  swapRequests,
  weeklyShifts,
} from "@/db/schema";
import {
  toApplicationRow,
  type MyApplication,
} from "@/lib/application-outcome";
import {
  assignmentKey,
  visibleOpenSwaps,
} from "@/lib/open-swap-visibility";
import { SHIFT_BLOCKS_SUBSTITUTION } from "@/lib/shift-filled";
import { busySlotKey } from "@/lib/slot-key";
import { getSlotMeta } from "@/lib/slot-meta";
import { isSlotPast } from "@/lib/slot-time";
import { jstToday, weekdayOf } from "@/lib/week";

/**
 * ⚠️ enum から導出する。手書きで並べていたため #215 で `recorded` を足したとき
 * 二重管理になっていた (tsc が比較の不整合として検出した)。
 */
export type SwapKind = (typeof swapKindEnum.enumValues)[number];
export type SwapStatus = "pending" | "approved" | "rejected" | "cancelled";

export type SwapApplicant = {
  applicationId: string;
  applicantId: string;
  applicantName: string;
  note: string | null;
};

export type MySwapRequest = {
  id: string;
  kind: SwapKind;
  date: string;
  slotNumber: number;
  slotLabel: string;
  weekdayLabel: string;
  reason: string;
  status: SwapStatus;
  nominatedName: string | null;
  approvedApplicantName: string | null;
  decisionNote: string | null;
  /**
   * 担当が変わって承認できなくなり、システムが締め切ったか (#293)。
   * 「取消」と出すと、本人が何もしていないのに取り消されたように読める
   */
  closedUnassignable: boolean;
  applicants: SwapApplicant[];
  /**
   * 教室長の代理募集か (#227)。`created_by !== requester_id` で判定する。
   * `requester_id` は「休む講師」なので、これが無いと本人が出した申請と
   * 区別できない。null は #227 以前か、作成者の profile 削除済み。
   */
  isProxy: boolean;
  createdAt: string;
};

export type OpenSwap = {
  id: string;
  kind: SwapKind;
  requesterName: string;
  date: string;
  slotNumber: number;
  slotLabel: string;
  weekdayLabel: string;
  reason: string;
  /** 自分が応募済みか (取り下げていない) */
  applied: boolean;
  /**
   * コマが既に終了しているか (#178)。**操作は塞がない** — 同日中の応募・承認は
   * 「実際に誰が入ったか」を記録する正当な操作なので残す。注意表示のための印。
   */
  isEnded: boolean;
  /** 過去日で、応募がサーバー側で弾かれるか (#165)。ボタンを落とす印 */
  isPastDate: boolean;
  /**
   * #331: 欠勤で教室長が指定した相手 (= 自分) への依頼か。応募ではなく
   * 「引き受ける / 断る」で返事し、引き受けるとその場で成立する
   */
  designated: boolean;
  /** 2026/12/02: 全員向けの募集 (open) を自分が「断る」にしたか */
  declined: boolean;
};

export type AdminSwapRequest = MySwapRequest & {
  requesterId: string;
  /**
   * #331: 欠勤で教室長が指定した相手への依頼か。相手が引き受けるとその場で
   * 成立するので、教室長の承認は要らない (返事待ちとして出す)
   */
  designated?: boolean;
  /**
   * 決定 (承認 / 却下 / 取り消し / 記録) の時刻 (#233)。履歴タブはこれで並べる
   * ので、根拠を画面にも出す。決定前は null
   */
  decidedAt: string | null;
  /**
   * 2026/12/02: 全員向けの募集 (open) を断った講師の名前。教室長の画面だけに出す
   * (誰が見たのか分からない、という室長の要望)
   */
  decliners?: string[];
  /** コマが既に終了しているか (#178)。注意表示のみ。承認は同日中なら通る */
  isEnded: boolean;
  /** 過去日で、承認がサーバー側で弾かれるか (#165)。承認ボタンを落とす印 */
  isPastDate: boolean;
  /**
   * 申請者が今もそのコマの担当か (#262)。条件は `decideSwapRequest` が
   * 付け替えに使う WHERE と同じ。false なら承認は必ず失敗するので、
   * 承認ボタンを落として却下 / 取り下げへ誘導する
   */
  requesterAssigned: boolean;
  requesterName: string;
};

function labelOf(meta: Awaited<ReturnType<typeof getSlotMeta>>, n: number) {
  const m = meta.get(n);
  return { label: m?.label ?? `${n}限`, start: m?.start ?? "", end: m?.end ?? "" };
}

/**
 * コマ定義を引いて終了済みか判定する (#178)。
 *
 * ⚠️ 交代・代講のガードは元々**日付粒度** (`date < jstToday()`) で、
 * 「今朝終わったコマを午後に交代」が素通りしていた。承認は weekly_shifts の
 * 担当を付け替えるので、実施済みコマが事後に書き換わると勤怠・給与の履歴が崩れる。
 * 申請 / 応募 / 承認の 3 経路すべてでこれを通すこと。
 */
/**
 * 「その講師が今もそのコマの担当か」を引く (#259 / #262)。
 *
 * ⚠️ **条件は `decideSwapRequest` が付け替えに使う WHERE と同じにすること**
 * (`weekly_shifts` に (担当者, 日, コマ) の行があるか、`upload_id` では絞らない)。
 * この条件から画面がずれることが #165 / #231 / #259 / #262 を生んだので、
 * **コピーを増やさずここに集約する**。
 *
 * ⚠️ 3 つ組そのもので照合する。`inArray` を 3 本 AND にすると
 * |日| × |コマ| × |その枠の講師| の直積を引く。呼び出し側は日付を絞らないため、
 * 閉じられていない古い pending が溜まるほど効いてくる。
 *
 * 索引は `weekly_shifts_tutor_idx` (tutor_id, date) が効く。
 */
async function loadAssignedKeys(
  rows: readonly { requesterId: string; date: string; slotNumber: number }[],
): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const assigned = await db
    .select({
      tutorId: weeklyShifts.tutorId,
      date: weeklyShifts.date,
      slotNumber: weeklyShifts.slotNumber,
    })
    .from(weeklyShifts)
    .where(
      or(
        ...rows.map((r) =>
          and(
            eq(weeklyShifts.tutorId, r.requesterId),
            eq(weeklyShifts.date, r.date),
            eq(weeklyShifts.slotNumber, r.slotNumber),
          ),
        ),
      ),
    );
  return new Set(
    assigned.map((a) => assignmentKey(a.tutorId, a.date, a.slotNumber)),
  );
}

export async function hasSlotEnded(
  date: string,
  slotNumber: number,
): Promise<boolean> {
  const meta = await getSlotMeta();
  return isSlotPast(date, meta.get(slotNumber)?.end ?? "");
}

/** db 本体・transaction のどちらでも受けられる executor 型 */
export type Executor =
  | typeof db
  | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * 指定講師がその (date, slotNumber) に既に出勤予定か。
 * 「同コマ出勤 = 代講不可」の clash 述語の単一ソース。応募 (applyToSwap)・
 * 指名の作成時検証 (createSwapRequest)・承認時の applicant 検証
 * (admin/requests/swap-actions) はいずれもこの 1 箇所を通す。transaction 内から
 * 呼ぶ場合は executor に tx を渡す (省略時は db 本体)。
 *
 * ⚠️ **「未定」のコマ (座席表に名前だけ、室長レビュー要望9) は出勤予定に
 * 数えない** (そのコマに欠勤の申請が無い限り)。授業が入っていない講師こそ
 * 代講を頼む相手なので、塞ぐと指名も応募もできなくなる。担当を付け替える側は
 * 直前に `removeUndecidedShift` で未定の行を消すこと (一意制約に当たる)。
 */
export async function isTutorBusyAt(
  date: string,
  slotNumber: number,
  tutorId: string,
  executor: Executor = db,
): Promise<boolean> {
  const rows = await executor
    .select({ id: weeklyShifts.id })
    .from(weeklyShifts)
    .where(
      and(
        eq(weeklyShifts.tutorId, tutorId),
        eq(weeklyShifts.date, date),
        eq(weeklyShifts.slotNumber, slotNumber),
        SHIFT_BLOCKS_SUBSTITUTION,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * そのコマが代講 (指名・募集) の対象外なら、その理由の文言。対象なら null。
 *
 * - 研修のコマ (#335 の `is_training`): 2026/11/21 本人「研修は欠勤だけ」
 * - 未定のコマ (生徒も研修も体験も入っていない、室長レビュー要望9):
 *   2026/11/21 本人「研修と同じで代講聞かなくて OK」
 *
 * 指名の依頼 (`sendDesignatedRequest`)・代理募集 (`createOpenSwapOnBehalf`)・
 * 承認 / 代理登録と一緒の代講の手配がここで確かめる。コマが無ければ null
 * (担当かどうかは呼び出し側が別に確かめている)。
 */
export async function noSubstituteReason(
  tutorId: string,
  date: string,
  slotNumber: number,
  executor: Executor = db,
): Promise<string | null> {
  const [shift] = await executor
    .select({ id: weeklyShifts.id, isTraining: weeklyShifts.isTraining })
    .from(weeklyShifts)
    .where(
      and(
        eq(weeklyShifts.tutorId, tutorId),
        eq(weeklyShifts.date, date),
        eq(weeklyShifts.slotNumber, slotNumber),
      ),
    )
    .limit(1);
  if (!shift) return null;
  if (shift.isTraining) return TRAINING_NO_SUBSTITUTE;
  const [student] = await executor
    .select({ id: shiftAssignments.id })
    .from(shiftAssignments)
    .where(eq(shiftAssignments.weeklyShiftId, shift.id))
    .limit(1);
  return student ? null : UNDECIDED_NO_SUBSTITUTE;
}

/** 研修のコマに代講を出そうとしたときの文言 */
export const TRAINING_NO_SUBSTITUTE =
  "研修のコマは代講の対象にしていません（欠勤だけ登録できます）。";

/** 未定のコマ (生徒も研修も体験も無い) に代講を出そうとしたときの文言 */
export const UNDECIDED_NO_SUBSTITUTE =
  "未定のコマ（生徒も研修も体験も入っていないコマ）は代講の対象にしていません（欠勤だけ登録できます）。";

/**
 * その講師がそのコマに出している pending の募集 (無ければ null)。
 *
 * 記録の取り消しで残っていた元講師の募集の案内 (`cancelApprovedSwap`、#293 より
 * 前の記録の分) と、欠勤の代理登録の案内 (`createAbsenceOnBehalf`) が使う。
 * ⚠️ 募集を閉じる `closeUnassignableSwap` (#293) は、同じ条件を UPDATE の
 * WHERE に自前で持つ (1 文にするため)。条件を変えるときは両方変えること。
 * `swap_requests_active_uniq` (0006) が (requester_id, date, slot_number) の
 * pending を 1 件に制限している (要望2 の 0058 から、欠勤の指名の依頼は対象外で
 * 複数ありうる。ここは「何か出したままか」が分かればよいので 1 件目を返す)
 */
export async function findPendingSwap(
  requesterId: string,
  date: string,
  slotNumber: number,
  executor: Executor = db,
): Promise<{ id: string; isProxy: boolean } | null> {
  const rows = await executor
    .select({ id: swapRequests.id, createdBy: swapRequests.createdBy })
    .from(swapRequests)
    .where(
      and(
        eq(swapRequests.requesterId, requesterId),
        eq(swapRequests.date, date),
        eq(swapRequests.slotNumber, slotNumber),
        eq(swapRequests.status, "pending"),
      ),
    )
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  // 代理募集 (#231) の判定は一覧 (`getPendingSwapRequests`) と同じ式
  return { id: r.id, isProxy: r.createdBy !== null && r.createdBy !== requesterId };
}

/**
 * 担当が変わって承認できなくなった募集を、**システムが中立に閉じる** (#293)。
 * 代講の記録 (#253) で元講師の募集、代講の取り消し (#287) で代講者の募集に使う。
 *
 * - `close_kind = 'unassignable'`。決めた人 (`decided_by`) と理由
 *   (`decision_note`) は空にする — 教室長の判断ではないので、講師の画面に
 *   「教室長より」と出さない。時刻だけ残す
 * - 閉じたことで通知は出さない。応募者への「締め切られました」と、
 *   申請者への知らせは呼び出し側が出す (1 通にするため)
 * - `status = 'pending'` を条件に更新する。同時に承認・取り下げされていれば
 *   閉じずに null を返す
 *
 * ⚠️ 閉じた募集は開き直さない。記録を取り消しても元講師の募集は閉じたまま
 * (#293 で決めた。開き直すと「誰がいつ閉じたか」の記録が崩れる)
 */
export async function closeUnassignableSwap(
  executor: Executor,
  requesterId: string,
  date: string,
  slotNumber: number,
): Promise<string | null> {
  // 探して閉じるのを 1 文にする (tx の中の往復を減らす)。
  // `swap_requests_active_uniq` (0006) で募集・交代申請の pending は多くても
  // 1 件。要望2 (0058) で欠勤の指名の依頼は複数ありうるが、それらもまとめて閉じる
  // (返すのは 1 件目の id。応募者がいるのは募集だけなので通知の用は足りる)
  const closed = await executor
    .update(swapRequests)
    .set({
      status: "cancelled",
      closeKind: "unassignable",
      decidedBy: null,
      // ⚠️ アプリの時計 (new Date()) ではなく DB の now() (= tx の開始時刻)。
      // 記録の行の created_at も同じ tx の now() なので、「この記録が閉じた
      // 募集」を時刻の一致で引ける (`hasUnassignableClosedSwap`)
      decidedAt: sql`now()`,
      decisionNote: null,
      // decided_at と同じ時計にそろえる
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(swapRequests.requesterId, requesterId),
        eq(swapRequests.date, date),
        eq(swapRequests.slotNumber, slotNumber),
        eq(swapRequests.status, "pending"),
      ),
    )
    .returning({ id: swapRequests.id });
  return closed[0]?.id ?? null;
}

/**
 * 記録 `recordId` が、その講師の募集を閉じたか (#293)。記録を取り消したとき、
 * 元講師の募集は記録の時点で閉じているので、教室長に「募集し直して」と
 * 案内するために使う。
 *
 * ⚠️ **その記録が閉じた募集だけを見る。** 講師・日・コマだけで探すと、前の
 * 記録 (取り消し済み) が閉じた募集や、代講者として閉じられた募集まで拾う。
 * 記録の行の `created_at` と、同じ tx で閉じた募集の `decided_at` はどちらも
 * DB の now() なので一致する (`closeUnassignableSwap`)。比べるのは SQL の中で
 * 行う (JS の Date はミリ秒までで、DB のマイクロ秒が落ちて一致しなくなる)
 */
export async function hasUnassignableClosedSwap(
  executor: Executor,
  requesterId: string,
  recordId: string,
): Promise<boolean> {
  const record = alias(swapRequests, "closingRecord");
  const rows = await executor
    .select({ id: swapRequests.id })
    .from(swapRequests)
    .innerJoin(record, eq(record.id, recordId))
    .where(
      and(
        eq(swapRequests.requesterId, requesterId),
        eq(swapRequests.date, record.date),
        eq(swapRequests.slotNumber, record.slotNumber),
        eq(swapRequests.status, "cancelled"),
        eq(swapRequests.closeKind, "unassignable"),
        eq(swapRequests.decidedAt, record.createdAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * 行 → コマ別の出勤講師 id。DB を触らない純関数なのでテストできる。
 */
export function groupBusyBySlot(
  rows: { date: string; slotNumber: number; tutorId: string }[],
): Record<string, string[]> {
  const busy: Record<string, string[]> = {};
  for (const row of rows) {
    const key = busySlotKey(row.date, row.slotNumber);
    (busy[key] ??= []).push(row.tutorId);
  }
  return busy;
}

/**
 * 指定コマ群について「そのコマに出勤予定の講師 id」を引く (#181)。
 *
 * 指名セレクトで同コマ出勤中の講師を disable するための先出し情報。
 * ⚠️ **これは整合性の境界ではない**。指名の可否は createSwapRequest 側の
 * `isTutorBusyAt` が担保する (UI を通らない経路があるため)。ここはあくまで
 * 「選んで送信して初めてエラーになる」体験を減らすためのもの。
 *
 * ⚠️ 条件を `date IN (...) AND slot IN (...)` にしないこと。日付とコマの
 * 直積になり、**別のコマの出勤を拾って余計な講師を disable する**。
 * ペアごとに OR で並べて厳密に指定する。
 */
export async function getBusyTutorIdsBySlot(
  slots: { date: string; slotNumber: number }[],
): Promise<Record<string, string[]>> {
  // ⚠️ この早期 return は load-bearing。drizzle の `or()` は条件 0 件で
  // undefined を返し、`.where(undefined)` は WHERE 句ごと落ちるので、
  // 消すと weekly_shifts 全件を引いて**全講師が disable される**。
  // 「交代に出せるコマが 0 件」は新人講師や週明けに普通に起きる状態。
  if (slots.length === 0) return {};

  const rows = await db
    .select({
      date: weeklyShifts.date,
      slotNumber: weeklyShifts.slotNumber,
      tutorId: weeklyShifts.tutorId,
    })
    .from(weeklyShifts)
    .where(
      or(
        ...slots.map((s) =>
          and(
            eq(weeklyShifts.date, s.date),
            eq(weeklyShifts.slotNumber, s.slotNumber),
          ),
        ),
      ),
    );

  return groupBusyBySlot(rows);
}

/**
 * その (date, slotNumber) の代講に「応募資格のある」現役講師 id の一覧。
 * = 現役の tutor (自分を除く) から、同じコマに既に出勤予定の講師 (= {@link isTutorBusyAt}
 * が true = applyToSwap の clash で弾かれる) を除いたもの。単発判定は isTutorBusyAt、
 * 一括の宛先解決はこちら、という一括版。open 募集の通知宛先の算出に使う
 * (named 指名先は createSwapRequest が作成時に検証するのでここは通らない)。
 * 通知宛先の解決にしか使わないため id のみ・ソートなし。
 */
export async function getEligibleApplicantIds(
  date: string,
  slotNumber: number,
  excludeId: string,
): Promise<string[]> {
  const [candidates, assigned] = await Promise.all([
    db
      .select({ id: profiles.id })
      .from(profiles)
      .where(
        and(
          arrayContains(profiles.roles, ["tutor"]),
          eq(profiles.isActive, true),
          ne(profiles.id, excludeId),
        ),
      ),
    db
      .select({ tutorId: weeklyShifts.tutorId })
      .from(weeklyShifts)
      .where(
        and(
          eq(weeklyShifts.date, date),
          eq(weeklyShifts.slotNumber, slotNumber),
          // 未定のコマの講師は応募できる (isTutorBusyAt と同じ決まり)
          SHIFT_BLOCKS_SUBSTITUTION,
        ),
      ),
  ]);
  const busy = new Set(assigned.map((r) => r.tutorId));
  return candidates.map((c) => c.id).filter((id) => !busy.has(id));
}

async function loadApplicants(
  requestIds: string[],
): Promise<Map<string, SwapApplicant[]>> {
  const map = new Map<string, SwapApplicant[]>();
  if (requestIds.length === 0) return map;
  const rows = await db
    .select({
      id: swapApplications.id,
      swapRequestId: swapApplications.swapRequestId,
      applicantId: swapApplications.applicantId,
      applicantName: profiles.displayName,
      note: swapApplications.note,
    })
    .from(swapApplications)
    .innerJoin(profiles, eq(profiles.id, swapApplications.applicantId))
    .where(
      and(
        inArray(swapApplications.swapRequestId, requestIds),
        isNull(swapApplications.withdrawnAt),
      ),
    )
    .orderBy(asc(swapApplications.createdAt));
  for (const r of rows) {
    const list = map.get(r.swapRequestId) ?? [];
    list.push({
      applicationId: r.id,
      applicantId: r.applicantId,
      applicantName: r.applicantName,
      note: r.note,
    });
    map.set(r.swapRequestId, list);
  }
  return map;
}

/** 講師: 自分が出した交代申請の履歴 */
export async function getTutorSwapRequests(
  tutorId: string,
): Promise<MySwapRequest[]> {
  const meta = await getSlotMeta();
  const nominee = alias(profiles, "nominee");
  const approved = alias(profiles, "approved");

  const rows = await db
    .select({
      id: swapRequests.id,
      kind: swapRequests.kind,
      date: swapRequests.date,
      slotNumber: swapRequests.slotNumber,
      reason: swapRequests.reason,
      status: swapRequests.status,
      decisionNote: swapRequests.decisionNote,
      closeKind: swapRequests.closeKind,
      nominatedName: nominee.displayName,
      approvedApplicantName: approved.displayName,
      createdBy: swapRequests.createdBy,
      createdAt: swapRequests.createdAt,
    })
    .from(swapRequests)
    .leftJoin(nominee, eq(nominee.id, swapRequests.nominatedTutorId))
    .leftJoin(approved, eq(approved.id, swapRequests.approvedApplicantId))
    .where(eq(swapRequests.requesterId, tutorId))
    .orderBy(desc(swapRequests.createdAt));

  const applicants = await loadApplicants(rows.map((r) => r.id));

  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as SwapKind,
    date: r.date,
    slotNumber: r.slotNumber,
    slotLabel: labelOf(meta, r.slotNumber).label,
    weekdayLabel: weekdayOf(r.date).label,
    reason: r.reason,
    status: r.status as SwapStatus,
    nominatedName: r.nominatedName,
    approvedApplicantName: r.approvedApplicantName,
    decisionNote: r.decisionNote,
    closedUnassignable: r.closeKind === "unassignable",
    applicants: applicants.get(r.id) ?? [],
    isProxy: r.createdBy !== null && r.createdBy !== tutorId,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** 講師: 応募できる代講募集 (open, pending, 自分以外, 指名は自分が指名先のみ) */
export async function getOpenSwapsForTutor(
  tutorId: string,
): Promise<OpenSwap[]> {
  const today = jstToday();
  const meta = await getSlotMeta();
  // #165: 過去日 pending の実害 (実施済みコマの再割当) は承認側 (decideSwapRequest)
  // で塞ぐ。一覧から過去日を除外すると、応募済みの過去 pending が withdraw 導線ごと
  // 消えて取り下げ不能になるため、ここでは日付で絞らない (応募/承認は各アクションで
  // ガード)。
  const rows = await db
    .select({
      id: swapRequests.id,
      kind: swapRequests.kind,
      requesterId: swapRequests.requesterId,
      requesterName: profiles.displayName,
      nominatedTutorId: swapRequests.nominatedTutorId,
      date: swapRequests.date,
      slotNumber: swapRequests.slotNumber,
      reason: swapRequests.reason,
      absenceRequestId: swapRequests.absenceRequestId,
    })
    .from(swapRequests)
    .innerJoin(profiles, eq(profiles.id, swapRequests.requesterId))
    .where(
      and(
        eq(swapRequests.status, "pending"),
        ne(swapRequests.requesterId, tutorId),
      ),
    )
    .orderBy(asc(swapRequests.date), asc(swapRequests.slotNumber));

  const myApps =
    rows.length > 0
      ? await db
          .select({ swapRequestId: swapApplications.swapRequestId })
          .from(swapApplications)
          .where(
            and(
              eq(swapApplications.applicantId, tutorId),
              isNull(swapApplications.withdrawnAt),
              inArray(
                swapApplications.swapRequestId,
                rows.map((v) => v.id),
              ),
            ),
          )
      : [];
  const appliedSet = new Set(myApps.map((a) => a.swapRequestId));
  const myDeclines =
    rows.length > 0
      ? await db
          .select({ swapRequestId: swapDeclines.swapRequestId })
          .from(swapDeclines)
          .where(
            and(
              eq(swapDeclines.tutorId, tutorId),
              inArray(
                swapDeclines.swapRequestId,
                rows.map((v) => v.id),
              ),
            ),
          )
      : [];
  const declinedSet = new Set(myDeclines.map((d) => d.swapRequestId));

  // #259: 担当が変わった募集は `decideSwapRequest` が必ず落とすので、
  // **一覧から外す** — 出したままだと承認され得ない募集に応募して待つ講師が出る
  const assignedKeys = await loadAssignedKeys(rows);

  const visible = visibleOpenSwaps(rows, tutorId, appliedSet, assignedKeys);

  return visible.map((r) => ({
    id: r.id,
    kind: r.kind as SwapKind,
    requesterName: r.requesterName,
    date: r.date,
    slotNumber: r.slotNumber,
    slotLabel: labelOf(meta, r.slotNumber).label,
    weekdayLabel: weekdayOf(r.date).label,
    reason: r.reason,
    applied: appliedSet.has(r.id),
    isEnded: isSlotPast(r.date, labelOf(meta, r.slotNumber).end),
    isPastDate: r.date < today,
    designated: r.absenceRequestId !== null,
    declined: declinedSet.has(r.id),
  }));
}

/** 2026/12/02: 募集ごとの「断った」講師の名前 (断った順) */
async function loadDecliners(
  requestIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (requestIds.length === 0) return map;
  const rows = await db
    .select({
      swapRequestId: swapDeclines.swapRequestId,
      name: profiles.displayName,
    })
    .from(swapDeclines)
    .innerJoin(profiles, eq(profiles.id, swapDeclines.tutorId))
    .where(inArray(swapDeclines.swapRequestId, requestIds))
    .orderBy(asc(swapDeclines.createdAt));
  for (const r of rows) {
    const list = map.get(r.swapRequestId) ?? [];
    list.push(r.name);
    map.set(r.swapRequestId, list);
  }
  return map;
}

/** 教室長: 未対応の交代申請 + 応募者 */
export async function getPendingSwapRequests(): Promise<AdminSwapRequest[]> {
  const today = jstToday();
  const meta = await getSlotMeta();
  const requester = alias(profiles, "requester");
  const nominee = alias(profiles, "nominee");

  const rows = await db
    .select({
      id: swapRequests.id,
      kind: swapRequests.kind,
      requesterId: swapRequests.requesterId,
      requesterName: requester.displayName,
      nominatedName: nominee.displayName,
      date: swapRequests.date,
      slotNumber: swapRequests.slotNumber,
      reason: swapRequests.reason,
      status: swapRequests.status,
      decisionNote: swapRequests.decisionNote,
      createdBy: swapRequests.createdBy,
      decidedAt: swapRequests.decidedAt,
      createdAt: swapRequests.createdAt,
      absenceRequestId: swapRequests.absenceRequestId,
    })
    .from(swapRequests)
    .innerJoin(requester, eq(requester.id, swapRequests.requesterId))
    .leftJoin(nominee, eq(nominee.id, swapRequests.nominatedTutorId))
    .where(eq(swapRequests.status, "pending"))
    .orderBy(asc(swapRequests.date), asc(swapRequests.slotNumber));

  const [applicants, decliners] = await Promise.all([
    loadApplicants(rows.map((r) => r.id)),
    loadDecliners(rows.map((r) => r.id)),
  ]);

  // #262: 担当が変わった募集は承認ボタンを落として却下 / 取り下げへ誘導する。
  // ⚠️ **一覧からは外さない** — 閉じるのは教室長の仕事で、外すと閉じる手段ごと
  // 消える (#259 の講師側とは逆)
  const assignedKeys = await loadAssignedKeys(rows);

  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as SwapKind,
    requesterId: r.requesterId,
    requesterName: r.requesterName,
    date: r.date,
    slotNumber: r.slotNumber,
    slotLabel: labelOf(meta, r.slotNumber).label,
    weekdayLabel: weekdayOf(r.date).label,
    reason: r.reason,
    status: r.status as SwapStatus,
    nominatedName: r.nominatedName,
    isEnded: isSlotPast(r.date, labelOf(meta, r.slotNumber).end),
    isPastDate: r.date < today,
    requesterAssigned: assignedKeys.has(
      assignmentKey(r.requesterId, r.date, r.slotNumber),
    ),
    approvedApplicantName: null,
    decisionNote: r.decisionNote,
    // 未対応の一覧なので閉じた募集は入らない
    closedUnassignable: false,
    applicants: applicants.get(r.id) ?? [],
    isProxy: r.createdBy !== null && r.createdBy !== r.requesterId,
    designated: r.absenceRequestId !== null,
    decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
    decliners: decliners.get(r.id) ?? [],
    createdAt: r.createdAt.toISOString(),
  }));
}

/**
 * その募集に応募していて、まだ取り下げていない講師の id (#238 / #245)。
 *
 * ⚠️ **募集の status を更新した「後」に呼ぶこと。** 先に取ると、SELECT と
 * UPDATE の間に入った応募を取りこぼして通知が届かない。後なら `applyToSwap` の
 * `FOR UPDATE` で両方向とも安全 (応募が先 → こちらの UPDATE がロック待ち /
 * こちらが先 → applyToSwap が status 再検証で弾かれ応募が生まれない)。
 * 決定は `swap_applications` を書き換えない (`withdrawnAt` を立てるのは講師の
 * 自己取り下げだけ) ので、後から引いても実質同じ結果になる。厳密には、
 * コミット後に落選者が自分で取り下げるとその人は対象から外れるが、本人が
 * 降りたということなので無害。
 */
export async function getActiveApplicantIds(swapRequestId: string): Promise<string[]> {
  const rows = await db
    .select({ applicantId: swapApplications.applicantId })
    .from(swapApplications)
    .where(
      and(
        eq(swapApplications.swapRequestId, swapRequestId),
        isNull(swapApplications.withdrawnAt),
      ),
    );
  return rows.map((r) => r.applicantId);
}

export type { MyApplication };

/**
 * 自分が関わった代講の**結果**一覧 (#245 / #247)。
 *
 * ⚠️ **`swap_requests` 起点**。自分の応募 (`swap_applications`) を left join し、
 * 「応募した」か「代講者として記録された」のどちらかで拾う。応募起点にすると
 * **教室長が記録した代講 (#215) が構造的に入らない** — 記録は募集も応募も
 * 経由しないので子行が 1 件も無く、`requester_id` は休む講師なので
 * `getTutorSwapRequests` にも出ない。#247 以前はどのクエリにも出なかった。
 *
 * ⚠️ 別の一覧に分けない。分けると「応募して選ばれた」行が
 * `swap_applications` と `approved_applicant_id` の両方に該当して重複する。
 * 応募か記録かは outcome の違いであって、一覧を分ける理由にはならない。
 *
 * ⚠️ `pending` は除く (応募中は募集一覧に「応募済み」として出ている)。
 * 自分で取り下げた応募も除く (結果を知る必要が無い)。ただし**代講者として
 * 記録されていれば、取り下げ済みでも出す** — 実際に入ったコマなので。
 *
 * ⚠️ **件数で切らない。** 兄弟の講師向け一覧 (`getTutorSwapRequests` /
 * `getTutorAbsenceRequests`) はどちらも無制限で、件数は本人の関与回数で
 * 自然に抑えられる。無警告の打ち切りは「黙って切り捨てない」(#224) に反する。
 */
export async function getTutorApplications(
  tutorId: string,
): Promise<MyApplication[]> {
  const meta = await getSlotMeta();
  const requester = alias(profiles, "applicationRequester");
  const myApplication = alias(swapApplications, "myApplication");

  const rows = await db
    .select({
      id: swapRequests.id,
      applicationId: myApplication.id,
      date: swapRequests.date,
      slotNumber: swapRequests.slotNumber,
      requesterName: requester.displayName,
      reason: swapRequests.reason,
      status: swapRequests.status,
      approvedApplicantId: swapRequests.approvedApplicantId,
      closeKind: swapRequests.closeKind,
      note: swapRequests.decisionNote,
      decidedAt: swapRequests.decidedAt,
      updatedAt: swapRequests.updatedAt,
    })
    .from(swapRequests)
    .innerJoin(requester, eq(requester.id, swapRequests.requesterId))
    .leftJoin(
      myApplication,
      and(
        eq(myApplication.swapRequestId, swapRequests.id),
        eq(myApplication.applicantId, tutorId),
        isNull(myApplication.withdrawnAt),
      ),
    )
    .where(
      and(
        inArray(swapRequests.status, ["approved", "rejected", "cancelled"]),
        or(
          isNotNull(myApplication.id),
          eq(swapRequests.approvedApplicantId, tutorId),
        ),
      ),
    )
    .orderBy(
      desc(sql`coalesce(${swapRequests.decidedAt}, ${swapRequests.updatedAt})`),
      asc(swapRequests.id),
    );

  return rows.flatMap((r) => {
    const row = toApplicationRow(
      {
        id: r.id,
        status: r.status,
        date: r.date,
        slotNumber: r.slotNumber,
        slotLabel: labelOf(meta, r.slotNumber).label,
        weekdayLabel: weekdayOf(r.date).label,
        requesterName: r.requesterName,
        reason: r.reason,
        applicationId: r.applicationId,
        approvedApplicantId: r.approvedApplicantId,
        closeKind: r.closeKind,
        note: r.note,
        decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
        updatedAt: r.updatedAt.toISOString(),
      },
      tutorId,
    );
    return row ? [row] : [];
  });
}
