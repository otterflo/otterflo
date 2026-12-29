import { dayTitle, rowTime } from "@/lib/time";

/** When a design changed last, under its picture: "9:04 AM" today, "Friday" within the week, "Dec 17". There is room for the whole weekday. */
export function tileTime(iso: string, now: Date): string {
  const short = rowTime(iso, now);
  const day = dayTitle(iso, now);
  return short && day.startsWith(short) ? day : short;
}
