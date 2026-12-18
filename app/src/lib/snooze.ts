// Remind Me Later: an agent out of the way until a time, as Mail's snooze. It comes back by itself
// when the time comes, when it finishes another turn, or when it needs you (the core decides the
// last two). (Not the sidebar's "Snoozed" leaf: that is an agent whose idle CLI Shepherd stopped.)

export interface SnoozeChoice {
  label: string;
  until: number;
}

const at = (base: Date, days: number, hour: number) => {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};

/** The menu's choices, as Mail offers them: an hour, this evening (before 5 PM), tomorrow and next week at 9 AM. */
export function snoozeChoices(now = new Date()): SnoozeChoice[] {
  const out: SnoozeChoice[] = [{ label: "For 1 Hour", until: now.getTime() + 3_600_000 }];
  if (now.getHours() < 17) out.push({ label: "Until This Evening", until: at(now, 0, 18) });
  // Next week is the coming Monday; on a Sunday that is tomorrow, so "Tomorrow" would say it twice.
  if (now.getDay() !== 0) out.push({ label: "Until Tomorrow", until: at(now, 1, 9) });
  out.push({ label: "Until Next Week", until: at(now, ((8 - now.getDay()) % 7) || 7, 9) });
  return out;
}

/** When it wakes, for its row: "6:00 PM", "Tomorrow 9:00 AM", "Mon 9:00 AM". */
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

/** When it comes back, said in full: "Back at 6:00 PM", "Back tomorrow at 9:00 AM", "Back Mon at 9:00 AM". */
export function backText(until: number, now = Date.now()): string {
  const d = new Date(until);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day0 = new Date(now);
  day0.setHours(0, 0, 0, 0);
  const days = Math.floor((until - day0.getTime()) / 86_400_000);
  if (days <= 0) return `Back at ${time}`;
  if (days === 1) return `Back tomorrow at ${time}`;
  if (days <= 7) return `Back ${d.toLocaleDateString(undefined, { weekday: "short" })} at ${time}`;
  return `Back ${d.toLocaleDateString(undefined, { month: "numeric", day: "numeric" })} at ${time}`;
}

/** A choice as the menu shows it: "Until Tomorrow (9:00 AM)", "Until Next Week (Mon 9:00 AM)", "For 1 Hour (3:23 PM)". */
export function choiceText(c: SnoozeChoice, now = Date.now()): string {
  const d = new Date(c.until);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameDay = new Date(now).toDateString() === d.toDateString();
  const when = sameDay || c.label === "Until Tomorrow" ? time : `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return `${c.label} (${when})`;
}
