import "server-only";
import { and, arrayContains, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import {
  profiles,
  shiftAssignments,
  shiftConfirmations,
  shiftUploads,
  students,
  swapRequests,
  weeklyShifts,
} from "@/db/schema";
import {
  isUndecidedAssignment,
  type ParsedShiftCsv,
} from "@/lib/shift-csv-parser";
import { removeUndecidedShift, SHIFT_IS_FILLED } from "@/lib/shift-filled";
import { findMappingDuplicates } from "@/lib/mapping-validation";
import { findNonTutorIds } from "@/lib/tutor-validation";
import { substitutionNote } from "@/lib/substitution-note";
import { changedTutorWeeks } from "@/lib/weekly-confirmation";
import {
  shiftChangesByTutor,
  type CellChange,
} from "@/lib/shift-change-notice";
import {
  planSwapReapplication,
  type InsertedShift,
  type SkipReason,
} from "@/lib/swap-reapplication";

export type TeacherMapping = Record<string, string>; // teacherName → profileId

/**
 * コミット時のユーザー向け業務エラー (対応付け未完了・重複・無効な講師など)。
 * #165: DB の生エラーと区別し、これだけ UI に文言を返す (呼び出し側で判定)。
 */
export class UploadCommitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadCommitError";
  }
}

export type CommitUploadArgs = {
  parsed: ParsedShiftCsv;
  mappings: TeacherMapping;
  rawContent: string;
  originalFilename: string;
  fileBytes: number;
  uploadedBy: string;
};

export type CommitUploadResult = {
  uploadId: string;
  insertedShiftRows: number;
  insertedAssignmentRows: number;
  upsertedStudents: number;
  replacedDateCount: number;
  /** 取り込みで消えた承認済み代講のうち、付け替えを復元できた件数 (#210) */
  reappliedSwaps: number;
  /**
   * 復元できなかった承認済み代講 (#210)。新しい CSV で元の講師がそのコマに
   * 居ない = 基礎シフト自体が変わった場合。**握り潰さず呼び出し側に返す**。
   */
  unreappliedSwaps: {
    /** 同じ日・同じコマで 2 件失敗したときに区別できるように残す */
    swapId: string;
    date: string;
    slotNumber: number;
    reason: SkipReason;
  }[];
  /** approved なのに代講者の記録が無い行 (復元しようがない) の数 */
  missingApplicantSwaps: number;
  /**
   * #317: 取り込み直しでコマが変わり、シフトの確認を外した講師 (と週)。
   * 確認し直してもらうための通知に使う。確認していなかった講師は入らない
   */
  resetConfirmations: { tutorId: string; weekStart: string }[];
  /**
   * 室長レビュー要望9: 取り込み直しでコマが変わった講師と、変わったコマ。
   * 初めての取り込みでは空
   */
  shiftChanges: { tutorId: string; changes: CellChange[] }[];
};

/**
 * Persist a parsed CSV to the database and mark the upload as published.
 *
 * Semantics:
 * - `mappings` must cover every name in `parsed.uniqueTeacherNames`
 * - Students are upserted by `name_key` (= name, trimmed)
 * - Any pre-existing weekly_shifts within [weekStart, weekEnd] are deleted
 *   so the new upload fully replaces that week's published data
 * - All writes happen in a single transaction
 */
export async function commitShiftUpload(
  args: CommitUploadArgs,
): Promise<CommitUploadResult> {
  const { parsed, mappings, rawContent, originalFilename, fileBytes, uploadedBy } =
    args;

  // Validate mappings
  const missing = parsed.uniqueTeacherNames.filter((n) => !mappings[n]);
  if (missing.length > 0) {
    throw new UploadCommitError(
      `講師の対応付けが未完了です: ${missing.join(", ")}`,
    );
  }

  // 判定対象は CSV に実在する講師名のみに限定 (missing チェックと同じ正準ソース)。
  // クライアントが余分/古いキーを送っても誤検出しないようスコープを揃える。
  const scopedMappings: TeacherMapping = {};
  for (const name of parsed.uniqueTeacherNames) {
    scopedMappings[name] = mappings[name];
  }

  // #165: 割当先 ID の形式検証。改竄クライアントが非 uuid を送ると後続の
  // profiles クエリが "invalid input syntax for type uuid" で不透明に落ちるため、
  // 先に明確な業務エラーにする (pure・DB 到達前)。
  const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (parsed.uniqueTeacherNames.some((n) => !UUID_RE.test(scopedMappings[n]))) {
    throw new UploadCommitError("講師の割り当てが不正です。");
  }

  // 同一アカウントへの重複割当を拒否 (DB の unique 制約に当たる前に明示エラー)
  const dups = findMappingDuplicates(scopedMappings);
  if (dups.length > 0) {
    const detail = dups
      .map((d) => `「${d.csvNames.join("」「")}」`)
      .join(", ");
    throw new UploadCommitError(
      `同じ講師アカウントに複数の CSV 名が割り当てられています: ${detail}。1 名につき 1 アカウントにしてください。`,
    );
  }

  // CSV 内で同じ講師が同じ日・同じコマに 2 回以上現れるケースを検出
  // (座席を2つ持つ等)。mapping 重複とは別系統だが weekly_shifts_unique
  // (upload_id, tutor_id, date, slot_number) 違反になるため事前に弾く。
  const seen = new Set<string>();
  const collisions: string[] = [];
  let totalAssignments = 0;
  for (const day of parsed.days) {
    if (day.isHoliday) continue;
    for (const slot of day.slots) {
      for (const a of slot.assignments) {
        totalAssignments++;
        const tutorId = scopedMappings[a.teacherName];
        if (!tutorId) continue;
        const key = `${day.date}|${slot.slotNumber}|${tutorId}`;
        if (seen.has(key)) {
          collisions.push(
            `${day.date} ${slot.slotNumber}限: ${a.teacherName}`,
          );
        } else {
          seen.add(key);
        }
      }
    }
  }
  if (collisions.length > 0) {
    const uniq = [...new Set(collisions)];
    throw new UploadCommitError(
      `同じ講師が同じ日・同じコマに重複しています: ${uniq.join(" / ")}。CSV を確認してください。`,
    );
  }

  // #165: 出勤データが 1 件も無い CSV は、置換のため週の公開済みシフトを削除する
  // 一方で何も挿入せず、無言でその週を全消去してしまう (truncated / 破損ファイル)。
  // 明示エラーにしてデータ消失を防ぐ (全休講週は公開対象が無いので上げない想定)。
  if (totalAssignments === 0) {
    throw new UploadCommitError(
      "CSV に出勤データ (講師の割り当て) が見つかりません。ファイルが正しいか確認してください。",
    );
  }

  // #165: 割当先が「講師ロールを持つアカウント」か検証する (findNonTutorIds に集約)。
  // FK だけでは admin 専用アカウント等にコマが割り当たりうるため tutor ロール必須。
  // is_active を課さない判断の根拠は findNonTutorIds のコメント参照。
  const nonTutorIds = new Set(
    await findNonTutorIds(Object.values(scopedMappings)),
  );
  const invalidNames = parsed.uniqueTeacherNames.filter((n) =>
    nonTutorIds.has(scopedMappings[n]),
  );
  if (invalidNames.length > 0) {
    throw new UploadCommitError(
      `割り当て先が講師アカウントではありません: ${invalidNames.join(", ")}`,
    );
  }

  const studentNames = [...new Set(parsed.uniqueStudentNames.map((n) => n.trim()).filter(Boolean))];

  return await db.transaction(async (tx) => {
    // 1) shift_uploads
    const [uploadRow] = await tx
      .insert(shiftUploads)
      .values({
        uploadedBy,
        weekStart: parsed.weekStart,
        weekEnd: parsed.weekEnd,
        rawContent,
        originalFilename,
        fileBytes,
        publishedAt: new Date(),
      })
      .returning({ id: shiftUploads.id });

    const uploadId = uploadRow.id;

    // 2) Upsert students
    let upsertedStudentCount = 0;
    if (studentNames.length > 0) {
      const ins = await tx
        .insert(students)
        .values(
          studentNames.map((n) => ({ name: n, nameKey: n })),
        )
        .onConflictDoNothing({ target: students.nameKey })
        .returning({ id: students.id });
      upsertedStudentCount = ins.length;
    }
    const studentRows = studentNames.length
      ? await tx
          .select({ id: students.id, nameKey: students.nameKey })
          .from(students)
          .where(inArray(students.nameKey, studentNames))
      : [];
    const studentIdByName = new Map(studentRows.map((s) => [s.nameKey, s.id]));

    // 3) Delete existing weekly_shifts for the dates this CSV actually covers
    //    (cascades to assignments). #165: 以前は [weekStart, weekEnd] 全域を消して
    //    いたため、truncated CSV で day-block が欠落した日の公開済みシフトまで
    //    巻き添え削除された。CSV に含まれる日付だけを置換対象にする。
    const uploadedDates = [...new Set(parsed.days.map((d) => d.date))];
    // #317: 取り込む前のコマ。最後に取り込んだ後と比べ、コマが変わった講師の
    // 確認だけを外す
    const cellsBefore =
      uploadedDates.length > 0
        ? await tx
            .select({
              tutorId: weeklyShifts.tutorId,
              date: weeklyShifts.date,
              slotNumber: weeklyShifts.slotNumber,
              // 要望9: 生徒 (体験を含む) か研修が入っているか。false = 未定
              filled: SHIFT_IS_FILLED,
            })
            .from(weeklyShifts)
            .where(inArray(weeklyShifts.date, uploadedDates))
        : [];
    if (uploadedDates.length > 0) {
      await tx.delete(weeklyShifts).where(inArray(weeklyShifts.date, uploadedDates));
    }

    // #335: 「全体研修」のコマに入れる、在籍している講師全員
    const groupTrainingTutorIds = parsed.days.some((d) =>
      d.slots.some((s) => s.groupTraining),
    )
      ? (
          await tx
            .select({ id: profiles.id })
            .from(profiles)
            .where(
              and(
                arrayContains(profiles.roles, ["tutor"]),
                eq(profiles.isActive, true),
              ),
            )
        ).map((r) => r.id)
      : [];

    // 4) Insert new weekly_shifts + shift_assignments
    let insertedShiftRows = 0;
    let insertedAssignmentRows = 0;
    // #210: 再適用の計画を DB に触る前に立てるため、挿入した在席情報を持つ
    const insertedShifts: InsertedShift[] = [];

    for (const day of parsed.days) {
      if (day.isHoliday) continue;
      for (const slot of day.slots) {
        for (const a of slot.assignments) {
          // #165: 検証済みの scopedMappings を使う (生の mappings は検証を迂回する)
          const tutorId = scopedMappings[a.teacherName];
          if (!tutorId) continue; // validated above, but be defensive

          const [shiftRow] = await tx
            .insert(weeklyShifts)
            .values({
              uploadId,
              tutorId,
              date: day.date,
              slotNumber: slot.slotNumber,
              seatNumber: a.seatNumber,
              isTraining: a.isTraining,
            })
            .returning({ id: weeklyShifts.id });

          insertedShiftRows++;
          insertedShifts.push({
            tutorId,
            date: day.date,
            slotNumber: slot.slotNumber,
            // 室長レビュー要望9: 名前だけの行は「未定」。代講の再適用では
            // そのコマに居ると数えない
            filled: !isUndecidedAssignment(a),
          });

          if (a.students.length > 0) {
            const rows = a.students
              .slice(0, 2)
              .map((s, idx) => {
                const sid = studentIdByName.get(s.name.trim());
                if (!sid) return null;
                return {
                  weeklyShiftId: shiftRow.id,
                  studentId: sid,
                  subject: s.subject,
                  position: (idx + 1) as 1 | 2,
                  isTrial: s.isTrial,
                };
              })
              .filter((r): r is NonNullable<typeof r> => r !== null);
            if (rows.length > 0) {
              await tx.insert(shiftAssignments).values(rows);
              insertedAssignmentRows += rows.length;
            }
          }
        }

        // #335: 全体研修。このコマに授業の行がある講師はそちらを優先する
        if (slot.groupTraining) {
          const assigned = new Set(
            slot.assignments
              .map((a) => scopedMappings[a.teacherName])
              .filter(Boolean),
          );
          const rows = groupTrainingTutorIds
            .filter((id) => !assigned.has(id))
            .map((tutorId) => ({
              uploadId,
              tutorId,
              date: day.date,
              slotNumber: slot.slotNumber,
              seatNumber: null,
              isTraining: true,
            }));
          if (rows.length > 0) {
            await tx.insert(weeklyShifts).values(rows);
            insertedShiftRows += rows.length;
            for (const r of rows) {
              insertedShifts.push({
                tutorId: r.tutorId,
                date: r.date,
                slotNumber: r.slotNumber,
              });
            }
          }
        }
      }
    }

    // 5) #210: 承認済み代講の付け替えを復元する。
    //
    // 上の delete→insert は CSV を正として基礎シフトを作り直すが、それだけだと
    // **承認済みの代講が黙って巻き戻る** (担当が元に戻り、is_override と
    // `代講(承認済): A → B` の note が消える)。しかも swap_requests は approved の
    // まま残るので、申請履歴と座席表が食い違ったままになる。
    //
    // 「誰が実際にそのコマに入ったか」は swap_requests の approved 行にしか
    // 残らない (#178/#213。#215 の `recordSubstitution` も同じ形の行を作る) ので、
    // CSV で基礎を作り直したうえに、その事実を積み直す。
    //
    // ⚠️ **どれを適用するかは純関数 planSwapReapplication が決める**。順序
    // (連鎖代講) と衝突 (一意制約) を DB に触る前に確定させ、テストで固定する
    // ため。実 DB でしか動かせない処理なので、そこが唯一の防御線になる。
    const approved =
      uploadedDates.length > 0
        ? await tx
            .select({
              id: swapRequests.id,
              requesterId: swapRequests.requesterId,
              applicantId: swapRequests.approvedApplicantId,
              date: swapRequests.date,
              slotNumber: swapRequests.slotNumber,
              decidedAt: swapRequests.decidedAt,
              createdAt: swapRequests.createdAt,
            })
            .from(swapRequests)
            .where(
              and(
                eq(swapRequests.status, "approved"),
                inArray(swapRequests.date, uploadedDates),
              ),
            )
        : [];

    const plan = planSwapReapplication(
      insertedShifts,
      approved.flatMap((a) =>
        a.applicantId
          ? [{
              id: a.id,
              requesterId: a.requesterId,
              applicantId: a.applicantId,
              date: a.date,
              slotNumber: a.slotNumber,
              decidedAt: a.decidedAt,
              createdAt: a.createdAt,
            }]
          : [],
      ),
    );

    // 代講者の記録が無い approved は復元しようがない。黙って飛ばさず数える
    const missingApplicant = approved.filter((a) => !a.applicantId).length;

    const nameIds = [
      ...new Set(plan.applies.flatMap((a) => [a.noteFromId, a.noteToId])),
    ];
    const names =
      nameIds.length > 0
        ? await tx
            .select({ id: profiles.id, name: profiles.displayName })
            .from(profiles)
            .where(inArray(profiles.id, nameIds))
        : [];
    const nameOf = (id: string) =>
      names.find((n) => n.id === id)?.name ?? "不明";

    for (const a of plan.applies) {
      // 代講者が座席表に名前だけ載っている (未定) ときは、その行を消してから
      // 付け替える (weekly_shifts_unique に当たるため)
      if (a.clearUndecided) {
        await removeUndecidedShift(tx, a.setTutorId, a.date, a.slotNumber);
      }
      await tx
        .update(weeklyShifts)
        .set({
          tutorId: a.setTutorId,
          isOverride: true,
          note: substitutionNote(nameOf(a.noteFromId), nameOf(a.noteToId)),
        })
        .where(
          and(
            eq(weeklyShifts.uploadId, uploadId),
            eq(weeklyShifts.tutorId, a.matchTutorId),
            eq(weeklyShifts.date, a.date),
            eq(weeklyShifts.slotNumber, a.slotNumber),
          ),
        );
    }

    // #317: コマ (日付 × 何限) が変わった講師の、その週の確認を外す。比べるのは
    // 代講の再適用まで済んだあとのコマ (再適用で元に戻った担当は変わっていない)。
    // 担当する生徒だけの変更は数えない
    const cellsAfter =
      uploadedDates.length > 0
        ? await tx
            .select({
              tutorId: weeklyShifts.tutorId,
              date: weeklyShifts.date,
              slotNumber: weeklyShifts.slotNumber,
              // 要望9: 生徒 (体験を含む) か研修が入っているか。false = 未定
              filled: SHIFT_IS_FILLED,
            })
            .from(weeklyShifts)
            .where(inArray(weeklyShifts.date, uploadedDates))
        : [];
    const resetConfirmations: { tutorId: string; weekStart: string }[] = [];
    for (const ch of changedTutorWeeks(cellsBefore, cellsAfter)) {
      const removed = await tx
        .delete(shiftConfirmations)
        .where(
          and(
            eq(shiftConfirmations.tutorId, ch.tutorId),
            eq(shiftConfirmations.weekStart, ch.weekStart),
          ),
        )
        .returning({ id: shiftConfirmations.id });
      if (removed.length > 0) resetConfirmations.push(ch);
    }

    // 室長レビュー要望9: コマが変わった講師全員に知らせる。取り込む前にその
    // 日付のコマが 1 つも無かった (初めての取り込み) ときは「変更」ではないので
    // 送らない
    const shiftChanges =
      cellsBefore.length > 0
        ? [...shiftChangesByTutor(cellsBefore, cellsAfter)].map(
            ([tutorId, changes]) => ({ tutorId, changes }),
          )
        : [];

    return {
      shiftChanges,
      resetConfirmations,
      uploadId,
      insertedShiftRows,
      insertedAssignmentRows,
      upsertedStudents: upsertedStudentCount,
      replacedDateCount: parsed.days.filter((d) => !d.isHoliday).length,
      reappliedSwaps: plan.applies.length,
      unreappliedSwaps: plan.skipped.map((sk) => ({
        swapId: sk.swapId,
        date: sk.date,
        slotNumber: sk.slotNumber,
        reason: sk.reason,
      })),
      missingApplicantSwaps: missingApplicant,
    };
  });
}

/**
 * Fetch active tutors for mapping dropdown.
 */
export async function fetchActiveTutors() {
  const { profiles } = await import("@/db/schema");
  return await db
    .select({
      id: profiles.id,
      displayName: profiles.displayName,
      email: profiles.email,
      /** 取り込みで担当外の教科に注意を出すため */
      teachableSubjects: profiles.teachableSubjects,
    })
    .from(profiles)
    .where(and(arrayContains(profiles.roles, ["tutor"]), eq(profiles.isActive, true)))
    .orderBy(profiles.displayName);
}
