import { describe, expect, it } from "vitest";
import {
  calculateTokenCost,
  calibrateBudgetFromRemainingPct,
  classifyModelPool,
  isLightModel,
  normalizeModelKey,
  resolveModelPrice,
} from "../src/server/domain/pricing.js";

describe("pricing domain", () => {
  it("normalizes variant suffixes and model prefixes", () => {
    expect(normalizeModelKey("gemini-4-hydrogen-medium")).toBe("gemini-4-hydrogen");
    expect(normalizeModelKey("models/gemini-4-neon-high")).toBe("gemini-4-neon");
    expect(normalizeModelKey("claude-opus-5-5")).toBe("claude-opus-5.5");
    expect(normalizeModelKey("gemini-3-8-flash")).toBe("gemini-3.8-flash");
  });

  it("applies date-aware pricing for Gemini 3.8 Flash", () => {
    const before2027 = Date.parse("2026-12-31T23:59:59Z");
    const from2027 = Date.parse("2027-01-01T00:00:00Z");

    const pBefore = resolveModelPrice("gemini-3.8-flash", before2027);
    expect(pBefore).toEqual({ inputPerM: 0.75, outputPerM: 3.75, cacheReadPerM: 0.075 });

    const pAfter = resolveModelPrice("gemini-3.8-flash", from2027);
    expect(pAfter).toEqual({ inputPerM: 1.5, outputPerM: 7.5, cacheReadPerM: 0.15 });
  });

  it("calculates API-equivalent cost with overrides", () => {
    const cost = calculateTokenCost(
      1_000_000,
      2_000_000,
      500_000,
      "gemini-4-carbon",
      Date.parse("2026-12-17T10:00:00Z"),
    );
    // 1M * 4.0 + 2M * 0.4 + 0.5M * 20.0 = 4.0 + 0.8 + 10.0 = 14.8
    expect(cost).toBeCloseTo(14.8, 6);

    const overridden = calculateTokenCost(
      1_000_000,
      0,
      0,
      "gemini-4-carbon",
      Date.parse("2026-12-17T10:00:00Z"),
      { "gemini-4-carbon": { inputPerM: 10, outputPerM: 30, cacheReadPerM: 1 } },
    );
    expect(overridden).toBeCloseTo(10, 6);
  });

  it("classifies models into Gemini vs Claude & GPT pools and detects light models", () => {
    expect(classifyModelPool("gemini-4-hydrogen-medium")).toBe("gemini");
    expect(classifyModelPool("gemini-4-carbon")).toBe("gemini");
    expect(classifyModelPool("gemini-3.8-flash")).toBe("gemini");
    expect(classifyModelPool("claude-opus-5.5")).toBe("claude_gpt");
    expect(classifyModelPool("claude-sonnet-5.5-high")).toBe("claude_gpt");
    expect(classifyModelPool("gpt-5.2-codex")).toBe("claude_gpt");
    expect(classifyModelPool("o3-mini")).toBe("claude_gpt");

    expect(isLightModel("gemini-4-hydrogen-medium")).toBe(true);
    expect(isLightModel("gemini-3.8-flash")).toBe(true);
    expect(isLightModel("claude-sonnet-5.5")).toBe(true);
    expect(isLightModel("gemini-4-carbon")).toBe(false);
    expect(isLightModel("gemini-4-neon")).toBe(false);
    expect(isLightModel("claude-opus-5.5")).toBe(false);
  });

  it("calibrates pool budget from remaining percentage with edge-case guards", () => {
    // spent = 15.4, remaining = 86% => used = 14% => 15.4 / 0.14 = 110.00
    expect(calibrateBudgetFromRemainingPct(15.4, 86)).toEqual({
      ok: true,
      estimatedBudgetUsd: 110,
    });

    expect(calibrateBudgetFromRemainingPct(0, 86)).toMatchObject({
      ok: false,
      code: "ZERO_SPEND",
    });
    expect(calibrateBudgetFromRemainingPct(12, 0)).toMatchObject({
      ok: false,
      code: "REMAINING_0",
    });
    expect(calibrateBudgetFromRemainingPct(12, 100)).toMatchObject({
      ok: false,
      code: "REMAINING_100",
    });
    expect(calibrateBudgetFromRemainingPct(12, -5)).toMatchObject({
      ok: false,
      code: "INVALID_INPUT",
    });
  });
});
