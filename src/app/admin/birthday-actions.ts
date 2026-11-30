"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { requireRole } from "@/lib/auth";
import { db } from "@/db/client";
import { profiles } from "@/db/schema";
import { checkBirthday } from "@/lib/birthday";

type ActionResult = { ok: true } | { ok: false; error: string };

/**
 * 教室長が講師・教室長の誕生日 (月日) を登録・修正・削除する
 * (2026/11/30 本人の要望。登録は教室長だけ)。month / day を両方 null で削除。
 */
export async function saveProfileBirthday(input: {
  profileId: unknown;
  month: unknown;
  day: unknown;
}): Promise<ActionResult> {
  await requireRole("admin");
  const id = z.string().uuid().safeParse(input?.profileId);
  if (!id.success) return { ok: false, error: "入力が不正です。" };
  const checked = checkBirthday(input ?? {});
  if (!checked.ok) return checked;

  const updated = await db
    .update(profiles)
    .set({
      birthdayMonth: checked.month,
      birthdayDay: checked.day,
      updatedAt: new Date(),
    })
    .where(eq(profiles.id, id.data))
    .returning({ id: profiles.id });
  if (updated.length === 0) {
    return { ok: false, error: "見つかりません。" };
  }

  revalidatePath("/admin/tutors");
  revalidatePath(`/admin/tutors/${id.data}`);
  revalidatePath("/admin/admins");
  revalidatePath("/admin");
  revalidatePath("/tutor");
  return { ok: true };
}
