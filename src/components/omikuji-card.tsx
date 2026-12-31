"use client";

import { useCallback, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toFailedResult } from "@/lib/action-failure";
import { omikujiMessage } from "@/lib/omikuji";
import { drawOmikujiAction } from "@/app/tutor/omikuji-actions";
import { OmikujiBoxArt } from "./omikuji-box";
import {
  CEREMONY_MS,
  OmikujiCeremony,
  type CeremonyPhase,
} from "./omikuji-ceremony";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 講師ホーム: 新年のおみくじ (1 人 1 年 1 回)。引いたあとは結果を出し続ける */
export function OmikujiCard({ drawn }: { drawn: string | null }) {
  const [fortune, setFortune] = useState<string | null>(drawn);
  const [phase, setPhase] = useState<CeremonyPhase | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = useCallback(() => setPhase(null), []);

  const draw = async () => {
    setError(null);
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    // 箱を振っている間にサーバで引く。返事が遅いときは振り続ける
    const pending = drawOmikujiAction().catch(toFailedResult);
    if (!reduced) {
      setPhase("enter");
      await wait(CEREMONY_MS.enter);
      setPhase("shake");
      await wait(CEREMONY_MS.shake);
    }
    const res = await pending;
    if (!res.ok) {
      setPhase(null);
      setError(res.error);
      return;
    }
    if (!reduced) {
      for (const p of ["flip", "stickOut", "leave"] as const) {
        setPhase(p);
        await wait(CEREMONY_MS[p]);
      }
    }
    setFortune(res.fortune);
    setPhase("paper");
  };

  return (
    <section
      aria-label="新年のおみくじ"
      className="flex items-center gap-4 rounded-xl border border-rose-200 bg-gradient-to-br from-rose-50 to-amber-50 p-4 dark:border-rose-900 dark:from-rose-950/40 dark:to-amber-950/30"
    >
      <svg aria-hidden viewBox="75 66 150 282" className="h-28 shrink-0">
        <OmikujiBoxArt />
      </svg>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-rose-700 dark:text-rose-200">
          新年のおみくじ
        </p>
        {fortune ? (
          <>
            <p className="mt-1 font-serif text-3xl font-bold text-rose-700 dark:text-rose-200">
              {fortune}
            </p>
            <p className="mt-1 text-sm text-foreground/80">
              {omikujiMessage(fortune)}
            </p>
          </>
        ) : (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              1人1回だけ引けます（1/7まで）。
            </p>
            <Button
              className="mt-3 w-full bg-rose-700 text-white hover:bg-rose-800"
              disabled={phase !== null}
              onClick={draw}
            >
              おみくじを引く
            </Button>
          </>
        )}
        {error && (
          <p className="mt-2 flex items-center gap-1 text-sm text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            {error}
          </p>
        )}
      </div>
      {phase && (
        <OmikujiCeremony phase={phase} fortune={fortune} onClose={close} />
      )}
    </section>
  );
}
