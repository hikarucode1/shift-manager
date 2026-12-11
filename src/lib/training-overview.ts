import "server-only";
import {
  and,
  arrayContains,
  asc,
  eq,
  inArray,
  isNotNull,
} from "drizzle-orm";
import { db } from "@/db/client";
import {
  courseConfirmations,
  periods,
  profiles,
  trainingPeriodNotes,
  trainingPreferences,
} from "@/db/schema";
import { getSlotMeta, slotNumbers } from "@/lib/slot-meta";
import { weekdayOf } from "@/lib/week";

export type HeatmapPeriod = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
};

export type HeatmapSlot = {
  slotNumber: number;
  label: string;
  startTime: string;
  endTime: string;
};

export type HeatmapDay = {
  date: string;
  weekdayLabel: string;
  isWeekend: boolean;
};

export type HeatmapTutor = {
  id: string;
  name: string;
  /** #350: 文理 (未登録は null) と担当できる科目の key。絞り込みに使う */
  track: string | null;
  subjects: string[];
};

export type HeatmapData = {
  period: HeatmapPeriod;
  slots: HeatmapSlot[];
  days: HeatmapDay[];
  /** "date|slot" → 希望講師数 */
  counts: Record<string, number>;
  /** "date|slot" → 希望講師 (モーダル用、id 付き) */
  tutorsByCell: Record<string, HeatmapTutor[]>;
  /** Issue #75 (ε): "date|slot" → 確定済み講師 id の集合 */
  confirmedByCell: Record<string, string[]>;
  /**
   * Issue #75 post-merge fix: 希望未提出だが確定済の orphan tutor 一覧。
   * モーダル UI で取消チェックを描画するため id だけでなく name も持つ。
   */
  orphanTutors: Record<string, HeatmapTutor>;
  /** 最大希望者数 (色スケール用) */
  maxCount: number;
  submittedTutorCount: number;
  totalTutorCount: number;
  /**
   * まだ「提出する」を押していない有効な講師 (名前順)。教室長が声をかける相手。
   * draft は、コマを選んだ・備考などを書いたが一時保存のままの人
   */
  unsubmittedTutors: { id: string; name: string; draft: boolean }[];
};

function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function eachDate(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  let cur = startIso;
  for (let i = 0; i < 366 && cur <= endIso; i++) {
    out.push(cur);
    cur = addDaysIso(cur, 1);
  }
  return out;
}

/** 教室長: ヒートマップ対象の講習期間 (未アーカイブ, 新しい順)。#110 で全期間=講習期間 */
export async function getHeatmapPeriods(): Promise<HeatmapPeriod[]> {
  const rows = await db
    .select({
      id: periods.id,
      name: periods.name,
      startDate: periods.startDate,
      endDate: periods.endDate,
    })
    .from(periods)
    .where(eq(periods.isArchived, false))
    .orderBy(asc(periods.startDate));
  return rows.sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 指定講習期間の希望ヒートマップ */
export async function getHeatmapData(
  periodId: string,
): Promise<HeatmapData | null> {
  // 非 UUID は即 null (Postgres の uuid キャストエラー=500 を防ぐ)
  if (!UUID_RE.test(periodId)) return null;

  const prow = await db
    .select({
      id: periods.id,
      name: periods.name,
      startDate: periods.startDate,
      endDate: periods.endDate,
      isArchived: periods.isArchived,
    })
    .from(periods)
    .where(eq(periods.id, periodId))
    .limit(1);

  if (prow.length === 0 || prow[0].isArchived) {
    return null;
  }
  const p = prow[0];

  const [slotMeta, prefRows, tutorRows, confirmedRows] = await Promise.all([
    getSlotMeta(),
    db
      .select({
        date: trainingPreferences.date,
        slotNumber: trainingPreferences.slotNumber,
        tutorId: trainingPreferences.tutorId,
        tutorName: profiles.displayName,
        tutorTrack: profiles.track,
        tutorSubjects: profiles.teachableSubjects,
      })
      .from(trainingPreferences)
      .innerJoin(profiles, eq(profiles.id, trainingPreferences.tutorId))
      // 本番チェック No.12: 「提出する」を押した講師の希望だけ数える
      // (一時保存のままの希望は教室長に見せない)
      .innerJoin(
        trainingPeriodNotes,
        and(
          eq(trainingPeriodNotes.periodId, trainingPreferences.periodId),
          eq(trainingPeriodNotes.tutorId, trainingPreferences.tutorId),
          isNotNull(trainingPeriodNotes.submittedAt),
        ),
      )
      .where(
        and(
          eq(trainingPreferences.periodId, periodId),
          // 提出者は「有効な講師」に限定 (totalTutorCount と母集団を揃える)
          arrayContains(profiles.roles, ["tutor"]),
          eq(profiles.isActive, true),
        ),
      )
      .orderBy(asc(profiles.displayName)),
    // 有効な講師全員と、この期間の提出状態。提出は「提出する」を押したか
    // (submittedAt) で決める。希望 0 コマでも提出できるので、希望の有無では数えない
    db
      .select({
        id: profiles.id,
        name: profiles.displayName,
        noteTutorId: trainingPeriodNotes.tutorId,
        submittedAt: trainingPeriodNotes.submittedAt,
      })
      .from(profiles)
      .leftJoin(
        trainingPeriodNotes,
        and(
          eq(trainingPeriodNotes.periodId, periodId),
          eq(trainingPeriodNotes.tutorId, profiles.id),
        ),
      )
      .where(
        and(arrayContains(profiles.roles, ["tutor"]), eq(profiles.isActive, true)),
      )
      .orderBy(asc(profiles.displayName)),
    // Issue #75 (ε): 期内の確定済み tutor を取得
    db
      .select({
        date: courseConfirmations.date,
        slotNumber: courseConfirmations.slotNumber,
        tutorId: courseConfirmations.tutorId,
      })
      .from(courseConfirmations)
      .where(eq(courseConfirmations.periodId, periodId)),
  ]);

  const counts: Record<string, number> = {};
  const tutorsByCell: Record<string, HeatmapTutor[]> = {};
  let maxCount = 0;

  for (const r of prefRows) {
    const key = `${r.date}|${r.slotNumber}`;
    const list = tutorsByCell[key] ?? (tutorsByCell[key] = []);
    list.push({
      id: r.tutorId,
      name: r.tutorName,
      track: r.tutorTrack,
      subjects: r.tutorSubjects,
    });
    const c = (counts[key] = (counts[key] ?? 0) + 1);
    if (c > maxCount) maxCount = c;
  }

  const confirmedByCell: Record<string, string[]> = {};
  for (const r of confirmedRows) {
    const key = `${r.date}|${r.slotNumber}`;
    const list = confirmedByCell[key] ?? (confirmedByCell[key] = []);
    list.push(r.tutorId);
  }

  // Issue #75 post-merge fix: 希望提出していない確定済 tutor (orphan) の name を解決。
  // モーダルでチェックボックス描画 + 取消保存に必要。
  const submittedIds = new Set(prefRows.map((r) => r.tutorId));
  const orphanIdSet = new Set<string>();
  for (const r of confirmedRows) {
    if (!submittedIds.has(r.tutorId)) orphanIdSet.add(r.tutorId);
  }
  const orphanTutors: Record<string, HeatmapTutor> = {};
  if (orphanIdSet.size > 0) {
    const orphanRows = await db
      .select({
        id: profiles.id,
        name: profiles.displayName,
        track: profiles.track,
        subjects: profiles.teachableSubjects,
      })
      .from(profiles)
      .where(inArray(profiles.id, Array.from(orphanIdSet)));
    for (const o of orphanRows) {
      orphanTutors[o.id] = o;
    }
  }

  // 一時保存: 提出前でも希望を選んでいる (prefRows は提出済みだけなので別に引く)
  const draftPrefRows = await db
    .selectDistinct({ tutorId: trainingPreferences.tutorId })
    .from(trainingPreferences)
    .where(eq(trainingPreferences.periodId, periodId));
  const hasDraftPrefs = new Set(draftPrefRows.map((r) => r.tutorId));
  const unsubmittedTutors = tutorRows
    .filter((t) => t.submittedAt === null)
    .map((t) => ({
      id: t.id,
      name: t.name,
      draft: t.noteTutorId !== null || hasDraftPrefs.has(t.id),
    }));

  const slots: HeatmapSlot[] = slotNumbers(slotMeta).map((n) => {
    const m = slotMeta.get(n);
    return {
      slotNumber: n,
      label: m?.label ?? `${n}限`,
      startTime: m?.start ?? "",
      endTime: m?.end ?? "",
    };
  });

  const days: HeatmapDay[] = eachDate(p.startDate, p.endDate).map((date) => {
    const { key, label } = weekdayOf(date);
    return {
      date,
      weekdayLabel: label,
      isWeekend: key === "sat" || key === "sun",
    };
  });

  return {
    period: {
      id: p.id,
      name: p.name,
      startDate: p.startDate,
      endDate: p.endDate,
    },
    slots,
    days,
    counts,
    tutorsByCell,
    confirmedByCell,
    orphanTutors,
    maxCount,
    submittedTutorCount: tutorRows.length - unsubmittedTutors.length,
    totalTutorCount: tutorRows.length,
    unsubmittedTutors,
  };
}

/** #319: 教室長の講習画面に出す、講師ごとの備考とテスト期間・長期休み */
export type TrainingTutorNote = {
  tutorId: string;
  name: string;
  note: string;
  testFrom: string | null;
  testTo: string | null;
  summerFrom: string | null;
  summerTo: string | null;
};

/**
 * 講習期間の、何か書いてある講師だけを名前順に返す。備考はこれまで講師が
 * 書けるだけで教室長の画面に出ていなかったので、テスト期間・長期休みと並べて出す
 */
export async function getTrainingTutorNotes(
  periodId: string,
): Promise<TrainingTutorNote[]> {
  const rows = await db
    .select({
      tutorId: trainingPeriodNotes.tutorId,
      name: profiles.displayName,
      note: trainingPeriodNotes.note,
      testFrom: trainingPeriodNotes.testFrom,
      testTo: trainingPeriodNotes.testTo,
      summerFrom: trainingPeriodNotes.summerFrom,
      summerTo: trainingPeriodNotes.summerTo,
    })
    .from(trainingPeriodNotes)
    .innerJoin(profiles, eq(profiles.id, trainingPeriodNotes.tutorId))
    .where(
      and(
        eq(trainingPeriodNotes.periodId, periodId),
        // 本番チェック No.12: 提出済みの講師だけ
        isNotNull(trainingPeriodNotes.submittedAt),
        arrayContains(profiles.roles, ["tutor"]),
        eq(profiles.isActive, true),
      ),
    )
    .orderBy(asc(profiles.displayName));
  return rows.filter(
    (r) => r.note.trim() !== "" || r.testFrom !== null || r.summerFrom !== null,
  );
}
