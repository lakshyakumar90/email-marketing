import type { WarmupDayRule } from './schemas';

export interface WarmupPlanConfig {
  startDailyCap: number;
  dailyIncrement: number;
  maxDailyCap: number;
  customSchedule?: WarmupDayRule[] | null;
}

/**
 * Resolves the exact maximum send limit for a sender on a given warmup day (1-indexed).
 * Checks explicit day-wise custom overrides first, then falls back to linear ramp clamped at maxDailyCap.
 */
export function resolveWarmupDailyCap(plan: WarmupPlanConfig, warmupDay: number): number {
  const safeDay = Math.max(1, Math.floor(warmupDay));

  if (plan.customSchedule && plan.customSchedule.length > 0) {
    const exactMatch = plan.customSchedule.find((rule) => rule.day === safeDay);
    if (exactMatch) {
      return Math.min(exactMatch.maxSends, plan.maxDailyCap);
    }

    // Use the highest defined day <= safeDay if schedule defines milestones (e.g. Day 1, 7, 14)
    const priorRules = plan.customSchedule
      .filter((rule) => rule.day <= safeDay)
      .sort((a, b) => b.day - a.day);

    if (priorRules.length > 0) {
      return Math.min(priorRules[0].maxSends, plan.maxDailyCap);
    }
  }

  const linearCap = plan.startDailyCap + (safeDay - 1) * plan.dailyIncrement;
  return Math.min(linearCap, plan.maxDailyCap);
}

/**
 * Generates a full N-day preview schedule for UI visualization and warmup plan editing.
 */
export function generateWarmupPreview(plan: WarmupPlanConfig, totalDays = 30): WarmupDayRule[] {
  const schedule: WarmupDayRule[] = [];
  for (let day = 1; day <= totalDays; day++) {
    schedule.push({
      day,
      maxSends: resolveWarmupDailyCap(plan, day),
    });
  }
  return schedule;
}
