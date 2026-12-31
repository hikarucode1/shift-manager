"use client";

import { useEffect, useRef } from "react";
import type { SeasonGreetingKind } from "@/lib/season-greeting";

/**
 * 年末年始の挨拶カード (2026/12/31 本人の要望)。
 * - 年末: カードの中で星がまたたき、ときどき流れ星
 * - 年始: 開いたときに紅白の紙吹雪が画面全体に数秒だけ降る (端末ごとに 1 回)
 * 「動きを減らす」設定の端末では動かさない
 */
export function SeasonGreeting({
  kind,
  name,
}: {
  kind: SeasonGreetingKind;
  name: string;
}) {
  return kind === "year-end" ? (
    <YearEndCard name={name} />
  ) : (
    <NewYearCard name={name} />
  );
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** canvas を CSS の大きさに合わせ、高解像度でも滲まないようにする */
function fit(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext("2d");
  ctx?.scale(dpr, dpr);
  return { ctx, w: width, h: height };
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function YearEndCard({ name }: { name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || reducedMotion()) return;
    const { ctx, w, h } = fit(canvas);
    if (!ctx) return;
    const stars = Array.from({ length: 40 }, () => ({
      x: rand(0, w),
      y: rand(0, h),
      r: rand(0.5, 1.4),
      p: rand(0, 6),
    }));
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        ctx.fillStyle = `rgba(255,255,255,${0.4 + 0.6 * Math.abs(Math.sin(t * 1.5 + s.p))})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      // 2.6 秒ごとに 0.9 秒かけて右上から左下へ流れ星
      const k = (t % 2.6) / 0.9;
      if (k < 1) {
        const sx = w * (0.95 - k * 0.6);
        const sy = h * (0.05 + k * 0.6);
        const g = ctx.createLinearGradient(sx, sy, sx + 60, sy - 40);
        g.addColorStop(0, "rgba(255,255,255,.95)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = g;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + 60, sy - 40);
        ctx.stroke();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <section
      aria-label="年末のあいさつ"
      className="relative flex items-center gap-3 overflow-hidden rounded-xl bg-gradient-to-br from-slate-900 to-indigo-900 p-4 text-indigo-50"
    >
      <canvas
        ref={ref}
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full"
      />
      <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-indigo-950 text-2xl">
        🌙
      </span>
      <div className="relative min-w-0">
        <p className="text-base font-bold">今年もお疲れさまでした</p>
        <p className="mt-0.5 text-sm text-indigo-100/85">
          {name} さん、1年ありがとうございました。よいお年をお迎えください。
        </p>
      </div>
    </section>
  );
}

const CONFETTI_COLORS = ["#e11d48", "#f43f5e", "#ffffff", "#fbbf24", "#be123c"];

function NewYearCard({ name }: { name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || reducedMotion()) return;
    // 紙吹雪は端末ごとに年 1 回だけ (毎回降ると操作の邪魔になる)
    const key = `season-confetti-${new Date().getFullYear()}`;
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      // localStorage が使えない端末では毎回降る (害はない)
    }
    const { ctx, w, h } = fit(canvas);
    if (!ctx) return;
    const parts = Array.from({ length: 120 }, (_, i) => ({
      x: rand(0, w),
      y: rand(-500, -10),
      pw: rand(5, 9),
      ph: rand(8, 14),
      vy: rand(1.5, 3.2),
      vx: rand(-0.6, 0.6),
      a: rand(0, 6),
      va: rand(-0.15, 0.15),
      c: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    }));
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, w, h);
      let alive = false;
      for (const p of parts) {
        p.y += p.vy;
        p.x += p.vx + Math.sin(t * 2 + p.a) * 0.5;
        p.a += p.va;
        if (p.y > h + 20) continue;
        alive = true;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.a);
        ctx.scale(1, Math.abs(Math.cos(t * 4 + p.a)));
        ctx.fillStyle = p.c;
        ctx.strokeStyle = "rgba(0,0,0,.08)";
        ctx.fillRect(-p.pw / 2, -p.ph / 2, p.pw, p.ph);
        ctx.strokeRect(-p.pw / 2, -p.ph / 2, p.pw, p.ph);
        ctx.restore();
      }
      // 全部落ちきったら止める
      if (alive) raf = requestAnimationFrame(frame);
      else {
        ctx.clearRect(0, 0, w, h);
        // 降りきってから記録する (途中で画面を離れたら次に開いたときもう一度)
        try {
          localStorage.setItem(key, "1");
        } catch {}
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <>
      <canvas
        ref={ref}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-50 size-full"
      />
      <section
        aria-label="新年のあいさつ"
        className="flex items-center gap-3 rounded-xl border border-rose-200 bg-gradient-to-br from-rose-50 to-amber-50 p-4 dark:border-rose-900 dark:from-rose-950/40 dark:to-amber-950/30"
      >
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-rose-100 text-2xl dark:bg-rose-900/60">
          🎍
        </span>
        <div className="min-w-0">
          <p className="text-base font-bold text-rose-700 dark:text-rose-200">
            あけましておめでとうございます
          </p>
          <p className="mt-0.5 text-sm text-rose-900/80 dark:text-rose-100/80">
            {name} さん、今年もよろしくお願いします。
          </p>
        </div>
      </section>
    </>
  );
}
