export function localMinute(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-") +
    "T" + [pad(date.getHours()), pad(date.getMinutes())].join(":");
}

export function scheduleDate(value: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || localMinute(date) !== value) {
    throw Error("Choose a valid date and time in your local time zone.");
  }
  requireFuture(date);
  return date;
}

export function requireFuture(date: Date): void {
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    throw Error("Choose a time in the future.");
  }
}

export function formatSchedule(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short"
  });
}
