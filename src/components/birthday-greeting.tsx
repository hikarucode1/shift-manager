import { Cake } from "lucide-react";

/** 誕生日の当日、本人のホームの一番上に出すお祝い (2026/11/30 本人の要望) */
export function BirthdayGreeting({ name }: { name: string }) {
  return (
    <section
      aria-label="誕生日のお祝い"
      className="flex items-center gap-3 rounded-xl border border-rose-200 bg-gradient-to-r from-rose-50 to-amber-50 p-4 dark:border-rose-900 dark:from-rose-950/40 dark:to-amber-950/30"
    >
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-900/60 dark:text-rose-200">
        <Cake className="size-6" />
      </span>
      <div className="min-w-0">
        <p className="text-base font-bold text-rose-700 dark:text-rose-200">
          お誕生日おめでとうございます！
        </p>
        <p className="mt-0.5 text-sm text-rose-900/80 dark:text-rose-100/80">
          {name} さんにとって素敵な1年になりますように。
        </p>
      </div>
    </section>
  );
}
