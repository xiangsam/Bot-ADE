// A moment ahead, as a row or a meter says it.

/** A time ahead, short: "6:00 PM", "Tomorrow 9:00 AM", "Mon 9:00 AM". */
export function wakeText(until: number, now = Date.now()): string {
  const d = new Date(until);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day0 = new Date(now);
  day0.setHours(0, 0, 0, 0);
  const days = Math.floor((until - day0.getTime()) / 86_400_000);
  if (days <= 0) return time;
  if (days === 1) return `Tomorrow ${time}`;
  if (days <= 7) return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString(undefined, { month: "numeric", day: "numeric" })} ${time}`;
}
