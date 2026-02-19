const DATE_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Mexico_City",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function getMexicoCityDayKey(now: Date = new Date()): string {
  const parts = DATE_PARTS.formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error("Unable to compute America/Mexico_City date");
  }

  return `${year}-${month}-${day}`;
}