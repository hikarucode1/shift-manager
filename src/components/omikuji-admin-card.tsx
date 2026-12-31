/** 教室長ダッシュボード: 新年のおみくじを誰が引いて何が出たか (1/1〜1/7 だけ出す) */
export function OmikujiAdminCard({
  draws,
}: {
  draws: { name: string; fortune: string }[];
}) {
  return (
    <section
      aria-label="新年のおみくじの結果"
      className="rounded-xl border border-rose-200 bg-white p-4 dark:border-rose-900 dark:bg-rose-950/20"
    >
      <p className="text-sm font-bold text-rose-700 dark:text-rose-200">
        新年のおみくじ（{draws.length}人が引きました）
      </p>
      {draws.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          まだ誰も引いていません。
        </p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {draws.map((d, i) => (
            <li
              key={i}
              className="rounded-full bg-rose-50 px-3 py-1 text-sm dark:bg-rose-900/40"
            >
              {d.name}：
              <span className="font-bold text-rose-700 dark:text-rose-200">
                {d.fortune}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
