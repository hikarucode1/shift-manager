import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { omikujiDraws, profiles } from "@/db/schema";
import { pickOmikuji } from "@/lib/omikuji";

/** その年にもう引いていれば結果、まだなら null */
export async function getOmikujiDraw(
  tutorId: string,
  year: number,
): Promise<{ fortune: string } | null> {
  const [row] = await db
    .select({ fortune: omikujiDraws.fortune })
    .from(omikujiDraws)
    .where(and(eq(omikujiDraws.tutorId, tutorId), eq(omikujiDraws.year, year)))
    .limit(1);
  return row ?? null;
}

/**
 * おみくじを引く。もう引いていれば、新しく引かずに前の結果を返す
 * (2 回押し・2 台同時でも、一意制約で 1 行だけ残る)
 */
export async function drawOmikuji(
  tutorId: string,
  year: number,
): Promise<{ fortune: string }> {
  await db
    .insert(omikujiDraws)
    .values({ tutorId, year, fortune: pickOmikuji(Math.random()) })
    .onConflictDoNothing({
      target: [omikujiDraws.tutorId, omikujiDraws.year],
    });
  const row = await getOmikujiDraw(tutorId, year);
  if (!row) throw new Error("omikuji draw not found after insert");
  return row;
}

/** 教室長: その年におみくじを引いた講師と結果 (引いた順) */
export async function listOmikujiDraws(
  year: number,
): Promise<{ name: string; fortune: string }[]> {
  return db
    .select({ name: profiles.displayName, fortune: omikujiDraws.fortune })
    .from(omikujiDraws)
    .innerJoin(profiles, eq(profiles.id, omikujiDraws.tutorId))
    .where(eq(omikujiDraws.year, year))
    .orderBy(asc(omikujiDraws.createdAt));
}
