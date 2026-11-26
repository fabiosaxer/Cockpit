import { NextResponse } from "next/server";

/**
 * Ungefaehrer Standort ueber die Internetverbindung (von Vercel pro Anfrage mitgeliefert).
 * Fallback fuer das Wetter, wenn der Browser keinen Gerätestandort freigibt. Nur angemeldet erreichbar.
 */
export function GET(request: Request) {
  const h = request.headers;
  const lat = Number(h.get("x-vercel-ip-latitude"));
  const lng = Number(h.get("x-vercel-ip-longitude"));
  const rawCity = h.get("x-vercel-ip-city");
  let city: string | null = null;
  try {
    city = rawCity ? decodeURIComponent(rawCity) : null;
  } catch {
    city = rawCity;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return NextResponse.json({ ok: false }, { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json(
    { ok: true, lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100, city },
    { headers: { "Cache-Control": "no-store" } },
  );
}
