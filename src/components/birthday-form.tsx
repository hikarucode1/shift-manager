"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Cake } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { isIndeterminate, toFailedResult } from "@/lib/action-failure";
import { birthdayLabel, daysInMonth } from "@/lib/birthday";
import { cn } from "@/lib/utils";
import { saveProfileBirthday } from "@/app/admin/birthday-actions";

const SELECT_CLASS =
  "h-9 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/**
 * 教室長が講師・教室長の誕生日 (月日) を登録する (2026/11/30 本人の要望)。
 * 当日はその人のホームにお祝いが出る。
 */
export function BirthdayForm({
  profileId,
  initialMonth,
  initialDay,
  compact = false,
}: {
  profileId: string;
  initialMonth: number | null;
  initialDay: number | null;
  /** 教室長管理の表の中に出すとき (カードで囲まない) */
  compact?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [month, setMonth] = useState<number | null>(initialMonth);
  const [day, setDay] = useState<number | null>(initialDay);
  const [notice, setNotice] = useState<
    { type: "ok" | "error"; text: string } | null
  >(null);

  const registered = birthdayLabel({ month: initialMonth, day: initialDay });
  const changed = month !== initialMonth || day !== initialDay;
  const maxDay = month === null ? 31 : daysInMonth(month);

  function submit(next: { month: number | null; day: number | null }) {
    setNotice(null);
    startTransition(async () => {
      const res = await saveProfileBirthday({ profileId, ...next }).catch(
        toFailedResult,
      );
      if (res.ok) {
        setNotice({
          type: "ok",
          text: next.month === null ? "誕生日の登録を消しました。" : "保存しました。",
        });
        router.refresh();
      } else {
        setNotice({ type: "error", text: res.error ?? "保存できませんでした。" });
        if (isIndeterminate(res)) router.refresh();
      }
    });
  }

  const body = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="誕生日の月"
          value={month ?? ""}
          onChange={(e) => {
            setNotice(null);
            const m = e.target.value === "" ? null : Number(e.target.value);
            setMonth(m);
            // 4/31 のようにありえない日付になったら日を空にする
            if (m !== null && day !== null && day > daysInMonth(m)) setDay(null);
          }}
          className={SELECT_CLASS}
        >
          <option value="">— 月 —</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <option key={m} value={m}>
              {m}月
            </option>
          ))}
        </select>
        <select
          aria-label="誕生日の日"
          value={day ?? ""}
          onChange={(e) => {
            setNotice(null);
            setDay(e.target.value === "" ? null : Number(e.target.value));
          }}
          className={SELECT_CLASS}
        >
          <option value="">— 日 —</option>
          {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {d}日
            </option>
          ))}
        </select>
        <Button
          size="sm"
          onClick={() => submit({ month, day })}
          disabled={isPending || !changed || month === null || day === null}
        >
          {isPending ? "保存中..." : "保存する"}
        </Button>
        {registered && (
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => {
              setMonth(null);
              setDay(null);
              submit({ month: null, day: null });
            }}
            disabled={isPending}
          >
            登録を消す
          </Button>
        )}
      </div>
      {notice && (
        <p
          role={notice.type === "error" ? "alert" : "status"}
          className={cn(
            "text-sm",
            notice.type === "error" ? "text-destructive" : "text-green-700",
          )}
        >
          {notice.text}
        </p>
      )}
    </div>
  );

  if (compact) return body;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5 text-base">
          <Cake className="size-4 text-muted-foreground" />
          誕生日
        </CardTitle>
        <CardDescription>
          登録すると、誕生日の当日に本人のホームにお祝いが出ます（年は入れません）。
          {registered ? ` 登録中: ${registered}` : " まだ登録していません。"}
        </CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
