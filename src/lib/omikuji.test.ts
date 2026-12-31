import { describe, expect, it } from "vitest";
import {
  isOmikujiPeriod,
  omikujiMessage,
  omikujiYear,
  OMIKUJI_RESULTS,
  pickOmikuji,
} from "./omikuji";

describe("isOmikujiPeriod", () => {
  it("1/1〜1/7 だけ引ける", () => {
    expect(isOmikujiPeriod("2027-01-01")).toBe(true);
    expect(isOmikujiPeriod("2027-01-07")).toBe(true);
    expect(isOmikujiPeriod("2027-01-08")).toBe(false);
    expect(isOmikujiPeriod("2026-12-31")).toBe(false);
    expect(isOmikujiPeriod("2027-02-01")).toBe(false);
  });
});

describe("omikujiYear", () => {
  it("JST の日付の年", () => {
    expect(omikujiYear("2027-01-01")).toBe(2027);
  });
});

describe("pickOmikuji", () => {
  it("端は最初と最後の結果", () => {
    expect(pickOmikuji(0)).toBe("大吉");
    expect(pickOmikuji(0.9999)).toBe("末吉");
  });
  it("重みの境目で次の結果に移る", () => {
    // 大吉 15 / 合計 100
    expect(pickOmikuji(0.149)).toBe("大吉");
    expect(pickOmikuji(0.15)).toBe("中吉");
  });
  it("凶は入れない", () => {
    expect(OMIKUJI_RESULTS.map((r) => r.fortune)).not.toContain("凶");
  });
});

describe("omikujiMessage", () => {
  it("結果ごとの一言、知らない結果は空", () => {
    expect(omikujiMessage("大吉")).not.toBe("");
    expect(omikujiMessage("凶")).toBe("");
  });
});
