export interface SendWindowConfig {
  daysOfWeek: number[]; // 0=Sun .. 6=Sat (e.g., [1,2,3,4,5] for Mon-Fri)
  startHourUtc: number; // 0..23
  endHourUtc: number; // 1..24
}

/**
 * Returns 0 if `now` is inside the allowed sending window; otherwise returns
 * the exact delay in milliseconds until the next allowed sending window opens.
 */
export function calculateWindowDelayMs(window: SendWindowConfig, now = new Date()): number {
  const allowedDays = new Set(window.daysOfWeek);
  if (allowedDays.size === 0) return 0;

  const day = now.getUTCDay();
  const hour = now.getUTCHours();

  if (allowedDays.has(day) && hour >= window.startHourUtc && hour < window.endHourUtc) {
    return 0;
  }

  // Search forward up to 8 days to find the next valid window start
  const candidate = new Date(now.getTime());
  candidate.setUTCMinutes(0, 0, 0);

  if (hour >= window.endHourUtc || !allowedDays.has(day)) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
    candidate.setUTCHours(window.startHourUtc);
  } else {
    candidate.setUTCHours(window.startHourUtc);
  }

  for (let i = 0; i < 8; i++) {
    if (allowedDays.has(candidate.getUTCDay())) {
      return Math.max(0, candidate.getTime() - now.getTime());
    }
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }

  return 0;
}
