"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CalendarOff,
  CheckCircle2,
  UploadCloud,
} from "lucide-react";
import { isIndeterminate, toFailedResult } from "@/lib/action-failure";
import type { SkipReason } from "@/lib/swap-reapplication";
import type { ParsedShiftCsv } from "@/lib/shift-csv-parser";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { WEEKDAYS } from "@/lib/shift-constants";
import { findMappingDuplicates } from "@/lib/mapping-validation";
import { cn } from "@/lib/utils";
import {
  commitUploadedCsv,
  createStubTutors,
  parseUploadedCsv,
  type DayOffConflictNotice,
  type DayOffNotice,
} from "./actions";
import { UNDECIDED_HINT, UNDECIDED_LABEL } from "@/lib/undecided-slot";
import { noticeDate } from "@/lib/week";
import { findSubjectMismatches } from "@/lib/seat-subject-check";
import { findSplitPairs } from "@/lib/seat-pair-check";

type Tutor = {
  id: string;
  displayName: string;
  email: string;
  /** 担当できる科目 (取り込み画面で作った未連携の講師は空) */
  teachableSubjects?: string[];
};
type Mappings = Record<string, string>; // teacherName -> tutorId or ""

type Stage = "idle" | "parsed" | "done";

/** 対応OK バッジ (一致/推定一致=緑)。アプリ共通の green 慣習に合わせる。 */
const OK_BADGE =
  "border-transparent bg-green-50 text-green-700 hover:bg-green-50";

const WIZARD_STEPS = ["アップロード", "マッピング確認", "確定・公開"] as const;

/**
 * 取り込みウィザードのステッパー (#128 デザイン screen 7)。
 * 完了=primary 丸✓ / 現在=accent 丸 / 未=muted 丸。
 * current = 現在ステップの 0-based index。finished で全完了表示。
 */
function Stepper({
  current,
  finished = false,
}: {
  current: number;
  finished?: boolean;
}) {
  return (
    <ol className="flex items-center gap-1 overflow-x-auto pb-1 text-sm">
      {WIZARD_STEPS.map((label, i) => {
        const done = finished || i < current;
        const active = !finished && i === current;
        return (
          <li key={label} className="flex items-center gap-1">
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium",
                done && "bg-primary text-primary-foreground",
                active && "bg-accent text-accent-foreground",
                !done && !active && "bg-muted text-muted-foreground",
              )}
            >
              {done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span
              className={cn(
                "whitespace-nowrap",
                active
                  ? "font-medium text-foreground"
                  : "text-muted-foreground",
              )}
            >
              {label}
            </span>
            {i < WIZARD_STEPS.length - 1 && (
              <span
                className={cn(
                  "mx-1 h-px w-6 shrink-0",
                  done ? "bg-primary" : "bg-border",
                )}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

type ParsedBundle = {
  parsed: ParsedShiftCsv;
  rawContent: string;
  originalFilename: string;
  fileBytes: number;
  /** #360: この週の承認済みの休み */
  dayOffs: DayOffNotice[];
};

/**
 * 再適用できなかった理由ごとの説明。
 *
 * ⚠️ **`Record<SkipReason, string>` にすること**。ハードコードの配列にしていた
 * ときは、reason を増やしても**その分が黙って表示から落ちて件数だけ合わなく
 * なる**状態だった (レビュー指摘)。網羅漏れをコンパイルエラーにする。
 */
const SKIP_TEXT: Record<SkipReason, string> = {
  "requester-absent":
    "新しい CSV にそのコマ自体がありません（編成の組み直し・休講など）。座席表と申請履歴が食い違うので確認してください。",
  "already-reflected":
    "CSV が既に代講後の状態を含んでいたため、付け替えは不要でした（座席表と申請履歴は一致しています）。「代講」の表示だけ付け直しました。",
  "applicant-conflict":
    "元の講師と代講者が両方そのコマに入っています。CSV から片方を消し忘れている可能性があります。",
};

export function UploadWizard({ tutors: serverTutors }: { tutors: Tutor[] }) {
  const router = useRouter();
  // 取り込み画面で作った未連携の講師。読み直しが届く前から候補に出すため、
  // サーバーの一覧に足して使う (同じ id は一度だけ)
  const [createdTutors, setCreatedTutors] = useState<Tutor[]>([]);
  const tutors = useMemo(() => {
    const ids = new Set(serverTutors.map((t) => t.id));
    return [...serverTutors, ...createdTutors.filter((t) => !ids.has(t.id))];
  }, [serverTutors, createdTutors]);
  const [stage, setStage] = useState<Stage>("idle");
  const [file, setFile] = useState<File | null>(null);
  const [bundle, setBundle] = useState<ParsedBundle | null>(null);
  const [mappings, setMappings] = useState<Mappings>({});
  const [isParsePending, startParse] = useTransition();
  const [isCommitPending, startCommit] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<
    | {
        insertedShiftRows: number;
        reappliedSwaps: number;
        unreappliedSwaps: {
          swapId: string;
          date: string;
          slotNumber: number;
          reason: SkipReason;
        }[];
        missingApplicantSwaps: number;
        insertedAssignmentRows: number;
        upsertedStudents: number;
        dayOffConflicts: DayOffConflictNotice[];
      }
    | null
  >(null);

  function reset() {
    setStage("idle");
    setFile(null);
    setBundle(null);
    setMappings({});
    setError(null);
    setResult(null);
  }

  function handleParse(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!file) {
      setError("ファイルを選択してください。");
      return;
    }
    const form = new FormData();
    form.append("file", file);
    startParse(async () => {
      const res = await parseUploadedCsv(form).catch(toFailedResult);
      if (!res.ok) {
        setError(res.error);
        // #202: reject 由来は「書いたか不明」なのでサーバーから読み直す。
        if (isIndeterminate(res)) router.refresh();
        return;
      }
      // Auto-map by exact display_name match.
      // 同名講師が複数いる場合 (#21) は順序依存の誤割当を避けるため
      // 自動選択せず未対応のまま残す (教室長が手動で選ぶ)。
      const byName = new Map<string, number>();
      for (const t of tutors) {
        byName.set(t.displayName, (byName.get(t.displayName) ?? 0) + 1);
      }
      const auto: Mappings = {};
      for (const name of res.parsed.uniqueTeacherNames) {
        const count = byName.get(name) ?? 0;
        auto[name] =
          count === 1
            ? (tutors.find((t) => t.displayName === name)?.id ?? "")
            : "";
      }
      setBundle({
        parsed: res.parsed,
        rawContent: res.rawContent,
        originalFilename: res.originalFilename,
        fileBytes: res.fileBytes,
        dayOffs: res.dayOffs,
      });
      setMappings(auto);
      setStage("parsed");
    });
  }

  function handleCommit() {
    if (!bundle) return;
    setError(null);
    const missing = bundle.parsed.uniqueTeacherNames.filter((n) => !mappings[n]);
    if (missing.length > 0) {
      setError(`未対応の講師があります: ${missing.join(", ")}`);
      return;
    }
    if (findMappingDuplicates(mappings).length > 0) {
      setError(
        "同じ講師アカウントに座席表の複数の名前が割り当てられています。修正してください。",
      );
      return;
    }
    startCommit(async () => {
      const res = await commitUploadedCsv({
        // #165 H2: parsed は送らない。サーバーが rawContent を再解析する。
        rawContent: bundle.rawContent,
        originalFilename: bundle.originalFilename,
        fileBytes: bundle.fileBytes,
        mappings,
      }).catch(toFailedResult);
      if (!res.ok) {
        setError(res.error);
        // #202: reject 由来は「書いたか不明」なのでサーバーから読み直す。
        if (isIndeterminate(res)) router.refresh();
        return;
      }
      setResult({
        insertedShiftRows: res.insertedShiftRows,
        reappliedSwaps: res.reappliedSwaps,
        unreappliedSwaps: res.unreappliedSwaps,
        missingApplicantSwaps: res.missingApplicantSwaps,
        insertedAssignmentRows: res.insertedAssignmentRows,
        upsertedStudents: res.upsertedStudents,
        dayOffConflicts: res.dayOffConflicts,
      });
      setStage("done");
      router.refresh();
    });
  }

  /* ------------------------------ render ----------------------------- */

  if (stage === "done" && result && bundle) {
    return (
      <div className="space-y-4">
        <Stepper current={2} finished />
        <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="text-primary" />
            公開しました
          </CardTitle>
          <CardDescription>
            {bundle.parsed.weekStart} 〜 {bundle.parsed.weekEnd} のシフトを反映
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-3 gap-3 text-sm">
            <Stat label="シフト" value={result.insertedShiftRows} suffix="件" />
            <Stat
              label="生徒割当"
              value={result.insertedAssignmentRows}
              suffix="件"
            />
            <Stat
              label="新規生徒"
              value={result.upsertedStudents}
              suffix="名"
            />
          </div>

          {/* #210: 取り込みは対象日の weekly_shifts を作り直すので、承認済みの
              代講は放っておくと黙って巻き戻る。復元した件数と、復元できなかった
              分を必ず出す (黙って消すと #210 と同じ形になる)。 */}
          {result.reappliedSwaps > 0 && (
            <p className="text-sm text-muted-foreground">
              承認済みの代講 {result.reappliedSwaps} 件を再適用しました。
            </p>
          )}
          {/* ⚠️ 理由ごとに分ける。「CSV が既に代講を反映している」は正常なのに
              一括で赤にすると偽陽性になり、警告が無視される訓練になる。 */}
          {result.unreappliedSwaps.length > 0 && (
            <div
              role="alert"
              className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <p className="font-medium">
                承認済みの代講 {result.unreappliedSwaps.length}{" "}
                件を再適用できませんでした。
              </p>
              {(Object.keys(SKIP_TEXT) as SkipReason[]).map((reason) => {
                const text = SKIP_TEXT[reason];
                const rows = result.unreappliedSwaps.filter(
                  (u) => u.reason === reason,
                );
                if (rows.length === 0) return null;
                return (
                  <div key={reason} className="space-y-0.5">
                    <p className="text-xs">{text}</p>
                    <ul className="list-disc pl-4 text-xs">
                      {rows.map((u) => (
                        <li key={u.swapId}>
                          {u.date} {u.slotNumber}限
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          {/* #360: 承認済みの休みの日に入れてしまったコマ */}
          {result.dayOffConflicts.length > 0 && (
            <div
              role="alert"
              className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <p className="font-medium">
                承認済みの休みの日に入っているコマが{" "}
                {result.dayOffConflicts.length} 件あります。
              </p>
              <ul className="list-disc pl-4 text-xs">
                {result.dayOffConflicts.map((c) => (
                  <li key={`${c.tutorName}|${c.date}|${c.slotLabel}`}>
                    {c.tutorName} {noticeDate(c.date)} {c.slotLabel}
                  </li>
                ))}
              </ul>
              <p className="text-xs">
                代講を探すか、本人と相談して直してください。
              </p>
            </div>
          )}

          {result.missingApplicantSwaps > 0 && (
            <p role="alert" className="text-sm text-destructive">
              承認済みなのに代講者の記録が無い申請が{" "}
              {result.missingApplicantSwaps} 件あります（復元できません）。
            </p>
          )}
          <div className="flex gap-2">
            <Button onClick={reset}>もう1週分アップロード</Button>
          </div>
        </CardContent>
      </Card>
      </div>
    );
  }

  if (stage === "parsed" && bundle) {
    return (
      <div className="space-y-4">
        <Stepper current={1} />
        <DayOffNoticeCard dayOffs={bundle.dayOffs} />
        <PreviewStage
          bundle={bundle}
          tutors={tutors}
          mappings={mappings}
          onMappingChange={(name, id) =>
            setMappings((prev) => ({ ...prev, [name]: id }))
          }
          onStubsCreated={(created) => {
            setCreatedTutors((prev) => [
              ...prev,
              ...created.map((c) => ({
                id: c.id,
                displayName: c.name,
                email: c.email,
              })),
            ]);
            setMappings((prev) => {
              const next = { ...prev };
              for (const c of created) next[c.name] = c.id;
              return next;
            });
            router.refresh();
          }}
          onCancel={reset}
          onCommit={handleCommit}
          isPending={isCommitPending}
          error={error}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Stepper current={0} />
      <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <UploadCloud />
          座席表ファイルを選択
        </CardTitle>
        <CardDescription>
          座席表の Excel (.xlsx) をそのまま選べます。体験授業の生徒は赤字、研修は生徒の欄に「研修」(全員なら講師の欄に「全体研修」の 1 行) と書いておくと、アプリでも見分けます。これまでの CSV (Shift_JIS) も使えます。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={handleParse}>
          <div className="space-y-2">
            <Label htmlFor="file">座席表 (Excel / CSV)</Label>
            <Input
              id="file"
              name="file"
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              required
            />
            {file && (
              <p className="text-xs text-muted-foreground">
                {file.name} ({Math.round(file.size / 1024)} KB)
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="flex items-center gap-1 text-sm text-destructive">
              <AlertCircle className="size-4" />
              {error}
            </p>
          )}
          <Button type="submit" disabled={isParsePending || !file}>
            {isParsePending ? "解析中..." : "読み取り"}
          </Button>
        </form>
      </CardContent>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------- */
/*  Preview stage                                                       */
/* -------------------------------------------------------------------- */

function PreviewStage({
  bundle,
  tutors,
  mappings,
  onMappingChange,
  onStubsCreated,
  onCancel,
  onCommit,
  isPending,
  error,
}: {
  bundle: ParsedBundle;
  tutors: Tutor[];
  mappings: Mappings;
  onMappingChange: (name: string, id: string) => void;
  /** 未登録の講師を未連携で作ったあと (名前 → 新しい講師) */
  onStubsCreated: (created: { name: string; id: string; email: string }[]) => void;
  onCancel: () => void;
  onCommit: () => void;
  isPending: boolean;
  error: string | null;
}) {
  const { parsed } = bundle;

  const stats = useMemo(() => {
    let teacherRows = 0;
    let studentAssignments = 0;
    let trials = 0;
    let trainings = 0;
    let groupTrainings = 0;
    // 室長レビュー要望9: 講師の名前だけの行 (生徒も研修も無い) =「未定」
    let undecided = 0;
    for (const day of parsed.days) {
      for (const slot of day.slots) {
        if (slot.groupTraining) groupTrainings++;
        for (const a of slot.assignments) {
          studentAssignments += a.students.length;
          if (a.isTraining) trainings++;
          trials += a.students.filter((st) => st.isTrial).length;
          if (a.students.length === 0 && !a.isTraining) undecided++;
          else teacherRows++;
        }
      }
    }
    return {
      teacherRows,
      studentAssignments,
      trials,
      trainings,
      groupTrainings,
      undecided,
      holidays: parsed.days.filter((d) => d.isHoliday).length,
    };
  }, [parsed]);

  const unmatchedCount = parsed.uniqueTeacherNames.filter(
    (n) => !mappings[n],
  ).length;

  const duplicates = useMemo(
    () => findMappingDuplicates(mappings),
    [mappings],
  );
  const tutorNameById = useMemo(
    () => new Map(tutors.map((t) => [t.id, t.displayName])),
    [tutors],
  );
  /** displayName ごとの講師アカウント数 (同名検出用) */
  const tutorCountByName = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tutors) m.set(t.displayName, (m.get(t.displayName) ?? 0) + 1);
    return m;
  }, [tutors]);
  /** CSV 名が「同名アカウント複数」で自動割当できない集合 (#21) */
  const ambiguousCsvNames = useMemo(() => {
    const s = new Set<string>();
    for (const n of parsed.uniqueTeacherNames) {
      if ((tutorCountByName.get(n) ?? 0) > 1) s.add(n);
    }
    return s;
  }, [parsed.uniqueTeacherNames, tutorCountByName]);
  /** 同名複数のうち「まだ手動選択されていない」もの (警告カード用) */
  const unresolvedAmbiguous = useMemo(
    () => [...ambiguousCsvNames].filter((n) => !mappings[n]),
    [ambiguousCsvNames, mappings],
  );
  /** 重複に巻き込まれている CSV 名の集合 (行ハイライト用) */
  const conflictingCsvNames = useMemo(() => {
    const s = new Set<string>();
    for (const d of duplicates) for (const n of d.csvNames) s.add(n);
    return s;
  }, [duplicates]);
  const hasDuplicates = duplicates.length > 0;

  // 講師の担当科目に無い教科のコマ。座席表は教室で決まった予定なので止めずに
  // 注意だけ出す (2026/12/05 本人)
  const subjectMismatches = useMemo(
    () =>
      findSubjectMismatches(
        parsed,
        mappings,
        new Map(tutors.map((t) => [t.id, t.teachableSubjects ?? []])),
      ),
    [parsed, mappings, tutors],
  );

  // 同じ生徒・同じ教科の続きのコマで講師が変わっているもの。座席表を組むときの
  // ミスに気づけるよう、止めずに注意だけ出す (2026/12/12 本人)
  const splitPairs = useMemo(() => findSplitPairs(parsed), [parsed]);

  // 未登録の講師 (同名が複数いて選べないだけの名前は除く)。教室長が名前を
  // 確かめてから、ボタンで「ログイン未連携」の講師として作る
  const unregisteredNames = parsed.uniqueTeacherNames.filter(
    (n) => !mappings[n] && !ambiguousCsvNames.has(n),
  );
  const [isStubPending, startStub] = useTransition();
  const [stubError, setStubError] = useState<string | null>(null);
  function handleCreateStubs() {
    setStubError(null);
    startStub(async () => {
      const res = await createStubTutors({ names: unregisteredNames }).catch(
        toFailedResult,
      );
      if (!res.ok) {
        setStubError(res.error);
        return;
      }
      onStubsCreated(res.tutors);
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">取り込み内容</CardTitle>
          <CardDescription>
            {parsed.weekStart} 〜 {parsed.weekEnd} / {bundle.originalFilename}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat label="講師" value={parsed.uniqueTeacherNames.length} suffix="名" />
            <Stat label="生徒" value={parsed.uniqueStudentNames.length} suffix="名" />
            <Stat label="出勤" value={stats.teacherRows} suffix="件" />
            <Stat label="休日" value={stats.holidays} suffix="日" />
          </div>
          {/* #335: 赤字の生徒 = 体験、生徒欄「研修」= 研修 */}
          {(stats.trials > 0 ||
            stats.trainings > 0 ||
            stats.groupTrainings > 0) && (
            <p className="mt-3 text-xs text-muted-foreground">
              体験授業 {stats.trials} 件・研修 {stats.trainings} 件を読み取りました。
              {stats.groupTrainings > 0 &&
                ` 全体研修が ${stats.groupTrainings} コマあり、在籍している講師全員を研修として入れます。`}
            </p>
          )}
          {stats.undecided > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              講師の名前だけのコマが {stats.undecided} 件あります。「{UNDECIDED_LABEL}（
              {UNDECIDED_HINT}）」として講師に見せます（出勤の数には入れていません）。
            </p>
          )}
          {parsed.activeTrainings.length > 0 && (
            <div className="mt-4 space-y-1 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">有効な講習期間</p>
              {parsed.activeTrainings.map((t) => (
                <p key={t.name}>
                  {t.name}（{t.startDate}〜{t.endDate}）
                </p>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            講師の対応付け
            {unmatchedCount > 0 && (
              <Badge variant="destructive" className="ml-2">
                {unmatchedCount} 件 未対応
              </Badge>
            )}
            {hasDuplicates && (
              <Badge variant="destructive" className="ml-2">
                {duplicates.length} 件 重複
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            座席表の講師名をシステム上の講師アカウントに割り当てます。自動一致したものは事前選択済みです。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {tutors.length === 0 ? (
            <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
              講師アカウントがまだありません。下の「未連携の講師として作る」で作るか、講師一覧から招待してください。
            </div>
          ) : (
            <div className="divide-y">
              {parsed.uniqueTeacherNames.map((name) => {
                const current = mappings[name] ?? "";
                const matched = Boolean(current);
                return (
                  <div
                    key={name}
                    className={cn(
                      "flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-3",
                      conflictingCsvNames.has(name) &&
                        "-mx-2 rounded-md bg-destructive/10 px-2",
                    )}
                  >
                    {/* CSV 講師名 (固定幅列では長名を省略表示、フル名は title で) */}
                    <span
                      title={name}
                      className="text-sm font-medium sm:w-36 sm:shrink-0 sm:truncate"
                    >
                      {name}
                    </span>
                    <ArrowRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" />
                    {/* 紐付け先 (Select) */}
                    <select
                      value={current}
                      onChange={(e) => onMappingChange(name, e.target.value)}
                      className={cn(
                        "h-9 min-w-[200px] rounded-md border bg-background px-2 text-sm sm:flex-1",
                        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                      )}
                    >
                      <option value="">— 未選択 —</option>
                      {tutors.map((t) => (
                        <option key={t.id} value={t.id}>
                          {/* 同名が複数いる時はメール併記で判別可能に (#21) */}
                          {(tutorCountByName.get(t.displayName) ?? 0) > 1
                            ? `${t.displayName}（${t.email}）`
                            : t.displayName}
                        </option>
                      ))}
                    </select>
                    {/* 状態 */}
                    <div className="sm:w-24 sm:shrink-0 sm:text-right">
                      {!matched ? (
                        ambiguousCsvNames.has(name) ? (
                          <Badge variant="destructive">要手動選択</Badge>
                        ) : (
                          <Badge variant="destructive">未対応</Badge>
                        )
                      ) : conflictingCsvNames.has(name) ? (
                        <Badge variant="destructive">重複</Badge>
                      ) : (
                        <Badge className={OK_BADGE}>対応OK</Badge>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {unregisteredNames.length > 0 && (
        <Card className="border-amber-300">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertCircle className="size-4 text-amber-600" />
              講師アカウントが無い名前があります（{unregisteredNames.length} 名）
            </CardTitle>
            <CardDescription>
              下の名前で「ログイン未連携」の講師を作り、そのまま対応付けます。名前に打ち間違いが無いか確かめてから押してください（間違っていれば Excel を直して読み込み直してください）。メールは、あとで講師一覧の「ログイン連携（招待メール送信）」から紐付けられます。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="flex flex-wrap gap-2 text-sm">
              {unregisteredNames.map((n) => (
                <li key={n} className="rounded-md bg-muted px-2 py-1 font-medium">
                  {n}
                </li>
              ))}
            </ul>
            <Button
              variant="outline"
              onClick={handleCreateStubs}
              disabled={isStubPending || isPending}
            >
              {isStubPending
                ? "作成中..."
                : `${unregisteredNames.length} 名を未連携の講師として作る`}
            </Button>
            {stubError && (
              <p role="alert" className="flex items-center gap-1 text-sm text-destructive">
                <AlertCircle className="size-4 shrink-0" />
                {stubError}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {hasDuplicates && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <AlertCircle className="size-4" />
              同じ講師アカウントへの重複割当
            </CardTitle>
            <CardDescription>
              1 つのアカウントに座席表の複数の名前を割り当てると、同じ講師が同じコマに重複し公開できません。
              いずれかを別のアカウントに変更してください。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {duplicates.map((d) => (
                <li
                  key={d.tutorId}
                  className="rounded-md bg-destructive/10 px-3 py-2"
                >
                  <span className="font-medium">
                    {tutorNameById.get(d.tutorId) ?? "(不明な講師)"}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    ← CSV「{d.csvNames.join("」「")}」
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {unresolvedAmbiguous.length > 0 && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <AlertCircle className="size-4" />
              同名の講師アカウントが複数あります
            </CardTitle>
            <CardDescription>
              以下の名前は同名アカウントが複数あるため自動割当していません。
              ドロップダウン（メール併記）から正しい講師を手動で選択してください。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {unresolvedAmbiguous.map((n) => (
                <li
                  key={n}
                  className="rounded-md bg-destructive/10 px-3 py-2"
                >
                  <span className="font-medium">{n}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    （該当アカウント{tutorCountByName.get(n)}件）
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {subjectMismatches.length > 0 && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <AlertCircle className="size-4" />
              担当外の教科のコマがあります（{subjectMismatches.length} 件）
            </CardTitle>
            <CardDescription>
              講師が登録している担当科目に無い教科です。座席表か、講師の担当科目（講師一覧）を確かめてください。このままでも公開はできます。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {subjectMismatches.map((m) => (
                <li
                  key={`${m.teacherName}|${m.date}|${m.slotLabel}|${m.studentName}`}
                  className="rounded-md bg-destructive/10 px-3 py-2"
                >
                  <span className="font-medium">{m.teacherName}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    {noticeDate(m.date)} {m.slotLabel} ／ {m.studentName}（{m.subject}）
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {splitPairs.length > 0 && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <AlertCircle className="size-4" />
              続きのコマで講師が変わっている生徒がいます（{splitPairs.length} 件）
            </CardTitle>
            <CardDescription>
              同じ生徒・同じ教科の 2 コマを、別々の講師が持つ組み方になっています。座席表を確かめてください。このままでも公開はできます。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {splitPairs.map((p) => (
                <li
                  key={`${p.date}|${p.firstSlotLabel}|${p.studentName}|${p.subject}`}
                  className="rounded-md bg-destructive/10 px-3 py-2"
                >
                  <span className="font-medium">
                    {p.studentName}（{p.subject}）
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    {noticeDate(p.date)} {p.firstSlotLabel} {p.firstTeacherName} → {p.secondSlotLabel}{" "}
                    {p.secondTeacherName}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">日別サマリ</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {parsed.days.map((d) => {
              const wLabel = WEEKDAYS.find((w) => w.key === d.weekday)?.label ?? "";
              // 名前だけのコマ (未定) は出勤に数えず、別に出す
              const undecided = d.slots.reduce(
                (n, s) =>
                  n +
                  s.assignments.filter(
                    (a) => a.students.length === 0 && !a.isTraining,
                  ).length,
                0,
              );
              const total =
                d.slots.reduce((a, s) => a + s.assignments.length, 0) - undecided;
              return (
                <div
                  key={d.date}
                  className="flex items-center justify-between rounded-md border px-3 py-2 text-sm"
                >
                  <span>
                    {d.date}（{wLabel}）
                  </span>
                  {d.isHoliday ? (
                    <Badge variant="outline">休日</Badge>
                  ) : (
                    <span className="text-muted-foreground">
                      {total} 出勤
                      {undecided > 0 && `・${UNDECIDED_LABEL} ${undecided}`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {error && (
        <p role="alert" className="flex items-center gap-1 text-sm text-destructive">
          <AlertCircle className="size-4" />
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={onCancel} disabled={isPending}>
          戻る
        </Button>
        <Button
          onClick={onCommit}
          disabled={isPending || unmatchedCount > 0 || hasDuplicates}
        >
          {isPending ? "公開中..." : "確定して公開"}
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- */
/*  Small bits                                                           */
/* -------------------------------------------------------------------- */

function Stat({
  label,
  value,
  suffix,
}: {
  label: string;
  value: number;
  suffix?: string;
}) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold">
        {value}
        {suffix && <span className="ml-1 text-sm text-muted-foreground">{suffix}</span>}
      </div>
    </div>
  );
}

/** #360: 取り込む週の承認済みの休み。取り込む前に気付けるように出す */
function DayOffNoticeCard({ dayOffs }: { dayOffs: DayOffNotice[] }) {
  if (dayOffs.length === 0) return null;
  return (
    <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <p className="flex items-center gap-1.5 font-medium">
        <CalendarOff className="size-4" />
        この週の休み希望（承認済み） {dayOffs.length} 件
      </p>
      <ul className="list-disc pl-5 text-xs">
        {dayOffs.map((d) => (
          <li key={`${d.tutorName}|${d.date}|${d.slotsLabel}`}>
            {d.tutorName} {noticeDate(d.date)} {d.slotsLabel}
          </li>
        ))}
      </ul>
      <p className="text-xs">
        この日に入れていると、公開したあとに警告が出ます。
      </p>
    </div>
  );
}
