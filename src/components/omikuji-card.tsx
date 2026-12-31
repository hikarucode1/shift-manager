"use client";

import { useState, useTransition } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toFailedResult } from "@/lib/action-failure";
import { omikujiMessage } from "@/lib/omikuji";
import { drawOmikujiAction } from "@/app/tutor/omikuji-actions";

/** 箱を振ってから棒が出るまで (ms)。結果はこれが終わってから出す */
const SHAKE_MS = 1300;
const STICK_MS = 700;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Phase = "idle" | "shaking" | "stick" | "done";

/** おみくじの箱 (六角柱を正面から見た形)。stick のとき上の穴から棒が出る */
function OmikujiBox({ phase }: { phase: Phase }) {
  return (
    <div className="relative mx-auto h-36 w-24" aria-hidden>
      {/* 棒 (箱の後ろから上に出る) */}
      <div
        className={
          phase === "stick" || phase === "done"
            ? "absolute -top-2 left-1/2 -ml-1.5 h-16 w-3 rounded-sm border border-amber-500 bg-amber-200 shadow motion-safe:animate-[omikuji-stick_0.5s_ease-out_both]"
            : "hidden"
        }
      >
        <span className="absolute top-1 left-0 w-full text-center text-[7px] leading-none text-rose-700">
          ●
        </span>
      </div>
      {/* 箱 */}
      <div
        className={
          phase === "shaking"
            ? "absolute top-10 left-0 h-26 w-24 origin-bottom motion-safe:animate-[omikuji-shake_0.65s_ease-in-out_2]"
            : "absolute top-10 left-0 h-26 w-24"
        }
      >
        <svg viewBox="0 0 96 104" className="size-full drop-shadow">
          {/* 胴 */}
          <path d="M8 8 L48 0 L88 8 L88 96 L48 104 L8 96 Z" fill="#b91c1c" />
          <path d="M48 0 L88 8 L88 96 L48 104 Z" fill="#991b1b" />
          {/* 上の面と穴 */}
          <path d="M8 8 L48 0 L88 8 L48 16 Z" fill="#7f1d1d" />
          <ellipse cx="48" cy="8" rx="5" ry="2.5" fill="#1c0a0a" />
          {/* 白い帯と文字 */}
          <rect x="34" y="26" width="28" height="64" rx="2" fill="#fff7ed" />
          <text
            x="48"
            y="40"
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill="#7f1d1d"
          >
            <tspan x="48" dy="0">
              お
            </tspan>
            <tspan x="48" dy="12">
              み
            </tspan>
            <tspan x="48" dy="12">
              く
            </tspan>
            <tspan x="48" dy="12">
              じ
            </tspan>
          </text>
        </svg>
      </div>
    </div>
  );
}

/** 講師ホーム: 新年のおみくじ (1 人 1 年 1 回)。引いたあとは結果を出し続ける */
export function OmikujiCard({ drawn }: { drawn: string | null }) {
  const [fortune, setFortune] = useState<string | null>(drawn);
  const [phase, setPhase] = useState<Phase>(drawn ? "done" : "idle");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const draw = () => {
    setError(null);
    setPhase("shaking");
    startTransition(async () => {
      // 箱を振っている間にサーバで引く。結果が早く返っても振り終わるまで見せない
      const [res] = await Promise.all([
        drawOmikujiAction().catch(toFailedResult),
        wait(SHAKE_MS),
      ]);
      if (!res.ok) {
        setPhase("idle");
        setError(res.error);
        return;
      }
      setPhase("stick");
      await wait(STICK_MS);
      setFortune(res.fortune);
      setPhase("done");
    });
  };

  return (
    <section
      aria-label="新年のおみくじ"
      className="rounded-xl border border-rose-200 bg-white p-4 dark:border-rose-900 dark:bg-rose-950/20"
    >
      <p className="text-sm font-bold text-rose-700 dark:text-rose-200">
        新年のおみくじ
      </p>
      {phase === "done" && fortune ? (
        <div className="mt-3 text-center motion-safe:animate-[omikuji-open_0.6s_ease-out]">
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
        <div className="mt-2 space-y-3">
          <OmikujiBox phase={phase} />
          {phase === "idle" ? (
            <>
              <p className="text-center text-sm text-muted-foreground">
                1人1回だけ引けます（1/7まで）。
              </p>
              <Button
                className="w-full bg-rose-600 text-white hover:bg-rose-700"
                disabled={isPending}
                onClick={draw}
              >
                おみくじを引く
              </Button>
            </>
          ) : (
            <p className="text-center text-sm text-muted-foreground">
              {phase === "shaking" ? "シャカシャカ…" : "出ました！"}
            </p>
          )}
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
