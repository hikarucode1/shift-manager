"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { omikujiMessage } from "@/lib/omikuji";
import { OmikujiBoxArt } from "./omikuji-box";
import styles from "./omikuji.module.css";

/** 演出の段階。shake はサーバの返事が来るまで続けられる */
export type CeremonyPhase =
  "enter" | "shake" | "flip" | "stickOut" | "leave" | "paper";

/** 各段階の長さ (ms)。omikuji.module.css の秒数と合わせる */
export const CEREMONY_MS = {
  enter: 600,
  shake: 1900,
  flip: 750,
  stickOut: 1500,
  leave: 350,
} as const;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** 金の粉が舞い、紙が開くときに中央から花びらと金箔が弾ける */
function Particles({ burst }: { burst: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const burstRef = useRef(burst);
  useEffect(() => {
    burstRef.current = burst;
  }, [burst]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    const dust = Array.from({ length: 45 }, () => ({
      x: rand(0, w),
      y: rand(0, h),
      r: rand(0.6, 2),
      v: rand(8, 26),
      p: rand(0, 6),
    }));
    type Petal = {
      x: number;
      y: number;
      vx: number;
      vy: number;
      a: number;
      va: number;
      size: number;
      gold: boolean;
    };
    let petals: Petal[] = [];
    let burstDone = false;
    let last = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      // 画面の更新回数 (60Hz / 120Hz) によらず同じ速さにする
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const t = now / 1000;
      ctx.clearRect(0, 0, w, h);
      for (const d of dust) {
        d.y -= d.v * dt;
        if (d.y < -4) d.y = h + 4;
        ctx.globalAlpha = 0.35 + 0.5 * Math.abs(Math.sin(t * 1.4 + d.p));
        ctx.fillStyle = "#fcd77f";
        ctx.beginPath();
        ctx.arc(d.x + Math.sin(t + d.p) * 8, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (burstRef.current && !burstDone) {
        burstDone = true;
        petals = Array.from({ length: 130 }, (_, i) => {
          const a = rand(0, Math.PI * 2);
          const s = rand(160, 720);
          return {
            x: w / 2,
            y: h * 0.45,
            vx: Math.cos(a) * s,
            vy: Math.sin(a) * s - 140,
            a: rand(0, 6),
            va: rand(-5, 5),
            size: rand(4, 9),
            gold: i % 2 === 0,
          };
        });
      }
      const drag = Math.exp(-1.9 * dt);
      for (const p of petals) {
        p.vx *= drag;
        p.vy = p.vy * drag + 130 * dt;
        p.x += (p.vx + Math.sin(t * 2 + p.a) * 22) * dt;
        p.y += p.vy * dt;
        p.a += p.va * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.a);
        ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(t * 3 + p.a)));
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = p.gold ? "#f7c948" : "#ffc2d1";
        ctx.beginPath();
        if (p.gold) ctx.rect(-p.size / 2, -p.size / 2, p.size, p.size);
        else ctx.ellipse(0, 0, p.size, p.size * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      petals = petals.filter((p) => p.y < h + 20);
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} aria-hidden />;
}

/** おみくじを引く全画面の演出。箱を振る → 逆さにする → 棒が出る → 紙が開く */
export function OmikujiCeremony({
  phase,
  fortune,
  onClose,
}: {
  phase: CeremonyPhase;
  fortune: string | null;
  onClose: () => void;
}) {
  const open = phase === "paper" && fortune !== null;
  const closeRef = useRef<HTMLButtonElement>(null);

  // 開いている間は後ろの画面を動かさない
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="新年のおみくじ"
      className={cn(
        styles.overlay,
        "fixed inset-0 z-[60] flex items-center justify-center overflow-hidden",
      )}
    >
      <div
        aria-hidden
        className={cn(
          styles.rays,
          (phase === "stickOut" || phase === "leave" || open) && styles.raysOn,
        )}
      />
      <Particles burst={open} />

      {!open && (
        <svg
          aria-hidden
          viewBox="0 0 300 420"
          className={cn(
            styles.scene,
            styles[phase],
            "relative h-[min(60vh,460px)]",
          )}
        >
          <ellipse
            className={styles.shadow}
            cx="150"
            cy="398"
            rx="78"
            ry="11"
            fill="#000"
            opacity="0.35"
          />
          <OmikujiBoxArt
            boxClassName={styles.box}
            stickClassName={styles.stick}
          />
        </svg>
      )}

      {open && (
        <div className="relative flex max-h-full flex-col items-center gap-6 p-6">
          <div
            className={cn(
              styles.paper,
              "w-64 border-x-4 border-double border-red-700/70 px-6 py-7 text-center text-stone-900 shadow-2xl",
            )}
          >
            <p className="border-b border-red-700/40 pb-3 text-sm tracking-[0.5em] text-red-800">
              新年御神籤
            </p>
            <p
              aria-live="polite"
              className={cn(
                styles.fortune,
                "my-7 text-8xl leading-tight font-bold text-red-700",
              )}
              aria-label={fortune}
            >
              {/* 縦書き。1 文字ずつ段にする */}
              {Array.from(fortune).map((c) => (
                <span key={c} className="block">
                  {c}
                </span>
              ))}
            </p>
            <p className="border-t border-red-700/40 pt-4 text-left text-sm leading-relaxed">
              {omikujiMessage(fortune)}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className={cn(
              styles.after,
              "min-h-11 rounded-full border border-amber-200/70 px-10 text-sm font-semibold text-amber-50",
            )}
          >
            閉じる
          </button>
        </div>
      )}
      {open && <div aria-hidden className={styles.flash} />}
    </div>,
    document.body,
  );
}
