"use client";

import { useState, useTransition } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toFailedResult } from "@/lib/action-failure";
import { omikujiMessage } from "@/lib/omikuji";
import { drawOmikujiAction } from "@/app/tutor/omikuji-actions";

/** 講師ホーム: 新年のおみくじ (1 人 1 年 1 回)。引いたあとは結果を出し続ける */
export function OmikujiCard({ drawn }: { drawn: string | null }) {
  const [fortune, setFortune] = useState<string | null>(drawn);
  const [justDrawn, setJustDrawn] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <section
      aria-label="新年のおみくじ"
      className="rounded-xl border border-rose-200 bg-white p-4 dark:border-rose-900 dark:bg-rose-950/20"
    >
      <p className="text-sm font-bold text-rose-700 dark:text-rose-200">
        新年のおみくじ
      </p>
      {fortune ? (
        <div
          className={
            justDrawn
              ? "mt-3 text-center motion-safe:animate-[omikuji-open_0.6s_ease-out]"
              : "mt-3 text-center"
          }
        >
          <p className="text-4xl font-bold tracking-widest text-rose-600 dark:text-rose-300">
            {fortune}
          </p>
          <p className="mt-2 text-sm text-foreground/80">
            {omikujiMessage(fortune)}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            おみくじは1人1回です。
          </p>
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          <p className="text-sm text-muted-foreground">
            1人1回だけ引けます（1/7まで）。
          </p>
          <Button
            className="w-full bg-rose-600 text-white hover:bg-rose-700"
            disabled={isPending}
            onClick={() => {
              setError(null);
              startTransition(async () => {
                const res = await drawOmikujiAction().catch(toFailedResult);
                if (res.ok) {
                  setFortune(res.fortune);
                  setJustDrawn(true);
                } else setError(res.error);
              });
            }}
          >
            {isPending ? "引いています..." : "おみくじを引く"}
          </Button>
          {error && (
            <p className="flex items-center gap-1 text-sm text-destructive">
              <AlertCircle className="size-4 shrink-0" />
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
