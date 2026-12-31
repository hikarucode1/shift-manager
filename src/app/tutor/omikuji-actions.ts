"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { jstToday } from "@/lib/week";
import { isOmikujiPeriod, omikujiYear } from "@/lib/omikuji";
import { drawOmikuji } from "@/lib/omikuji-db";

type ActionResult =
  { ok: true; fortune: string } | { ok: false; error: string };

/** 講師: 新年のおみくじを引く (1 人 1 年 1 回) */
export async function drawOmikujiAction(): Promise<ActionResult> {
  const { profile } = await requireRole("tutor");
  const today = jstToday();
  if (!isOmikujiPeriod(today)) {
    return { ok: false, error: "おみくじは 1/1〜1/7 だけ引けます。" };
  }
  const { fortune } = await drawOmikuji(profile.id, omikujiYear(today));
  revalidatePath("/tutor");
  return { ok: true, fortune };
}
