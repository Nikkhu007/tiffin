const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Returns YYYY-MM-DD in Asia/Kolkata (IST, UTC+5:30). */
export function todayIst(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Adds `days` calendar days to an ISO YYYY-MM-DD string. */
export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Returns tomorrow's YYYY-MM-DD in IST. */
export function tomorrowIst(now: Date = new Date()): string {
  return addDaysIso(todayIst(now), 1);
}

/** True if `isoDate` is strictly before today in IST. */
export function isPastDateIst(isoDate: string, now: Date = new Date()): boolean {
  return isoDate < todayIst(now);
}
