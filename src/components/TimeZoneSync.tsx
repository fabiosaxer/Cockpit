"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Meldet die Zeitzone des Geraets per Cookie; bei einem Wechsel (z.B. Reise) wird die Seite neu berechnet. */
export function TimeZoneSync() {
  const router = useRouter();
  useEffect(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const current = document.cookie.match(/(?:^|;\s*)tz=([^;]+)/)?.[1];
      if (tz && decodeURIComponent(current ?? "") !== tz) {
        document.cookie = `tz=${encodeURIComponent(tz)}; path=/; max-age=31536000; samesite=lax; secure`;
        router.refresh();
      }
    } catch {
      /* ohne Zeitzone gilt Zuerich */
    }
  }, [router]);
  return null;
}
