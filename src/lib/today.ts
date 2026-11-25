import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { TIME_ZONE, todayISO } from "./dates";

/** Zeitzone des Geraets (Cookie "tz", gesetzt von TimeZoneSync), sonst Europe/Zurich. */
export const getTimeZone = cache(async (): Promise<string> => {
  try {
    const tz = (await cookies()).get("tz")?.value;
    if (tz) {
      new Intl.DateTimeFormat("en", { timeZone: tz }); // wirft bei ungueltiger Zone
      return tz;
    }
  } catch {
    /* ungueltig oder ausserhalb einer Anfrage */
  }
  return TIME_ZONE;
});

/** Heutiges Datum in der Zeitzone des Geraets. */
export async function serverToday(): Promise<string> {
  return todayISO(new Date(), await getTimeZone());
}
