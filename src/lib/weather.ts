import { ZUZWIL } from "./sun";

export type WeatherKind = "clear" | "partly" | "overcast" | "fog" | "rain" | "snow" | "thunder";

export type Weather = {
  kind: WeatherKind;
  temp: number;
  lat: number;
  lng: number;
  /** device = Geraetestandort, ip = ungefaehr ueber die Verbindung, default = Zuzwil */
  place: "device" | "ip" | "default";
  city: string | null;
  /** Zeitzone beim Abruf: aendert sie sich (Reise), wird neu geladen */
  tz: string;
  at: number;
};

const CACHE_KEY = "cockpit.weather.v2";
const MAX_AGE = 30 * 60_000;
const MAX_AGE_FALLBACK = 5 * 60_000;

/** WMO-Wettercode (Open-Meteo) -> vereinfachte Wetterlage */
export function kindFromCode(code: number): WeatherKind {
  if (code === 0) return "clear";
  if (code <= 2) return "partly";
  if (code === 3) return "overcast";
  if (code === 45 || code === 48) return "fog";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "thunder";
  return "rain"; // 51-67 Niesel/Regen, 80-82 Schauer
}

export const WEATHER_LABEL: Record<WeatherKind, string> = {
  clear: "Sonnig",
  partly: "Leicht bewölkt",
  overcast: "Bedeckt",
  fog: "Nebel",
  rain: "Regen",
  snow: "Schnee",
  thunder: "Gewitter",
};

function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "";
  }
}

export function readCachedWeather(): Weather | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const w = JSON.parse(raw) as Weather;
    const maxAge = w.place === "device" ? MAX_AGE : MAX_AGE_FALLBACK;
    if (w.tz !== deviceTimeZone()) return null;
    return Date.now() - w.at < maxAge ? w : null;
  } catch {
    return null;
  }
}

function devicePosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      // auf ca. 1 km gerundet
      (p) =>
        resolve({
          lat: Math.round(p.coords.latitude * 100) / 100,
          lng: Math.round(p.coords.longitude * 100) / 100,
        }),
      () => resolve(null),
      { maximumAge: 15 * 60_000, timeout: 8000, enableHighAccuracy: false },
    );
  });
}

async function ipPosition(): Promise<{ lat: number; lng: number; city: string | null } | null> {
  try {
    const res = await fetch("/api/geo", { cache: "no-store" });
    if (!res.ok) return null;
    const j = (await res.json()) as { ok: boolean; lat?: number; lng?: number; city?: string | null };
    return j.ok && j.lat != null && j.lng != null ? { lat: j.lat, lng: j.lng, city: j.city ?? null } : null;
  } catch {
    return null;
  }
}

/** Standort: Geraet (falls freigegeben) -> ungefaehr ueber die Verbindung -> Zuzwil. */
async function position(): Promise<{ lat: number; lng: number; place: Weather["place"]; city: string | null }> {
  const [device, ip] = await Promise.all([devicePosition(), ipPosition()]);
  if (device) return { ...device, place: "device", city: ip?.city ?? null };
  if (ip) return { lat: ip.lat, lng: ip.lng, place: "ip", city: ip.city };
  return { ...ZUZWIL, place: "default", city: "Zuzwil" };
}

/** Aktuelles Wetter am Standort (Open-Meteo, ohne Schluessel). null bei Fehler. */
export async function loadWeather(): Promise<Weather | null> {
  const cached = readCachedWeather();
  if (cached) return cached;
  try {
    const { lat, lng, place, city } = await position();
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.json()) as { current?: { temperature_2m: number; weather_code: number } };
    if (!json.current) return null;
    const w: Weather = {
      kind: kindFromCode(json.current.weather_code),
      temp: Math.round(json.current.temperature_2m),
      lat,
      lng,
      place,
      city,
      tz: deviceTimeZone(),
      at: Date.now(),
    };
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(w));
      localStorage.removeItem("cockpit.weather");
    } catch {
      /* privater Modus */
    }
    return w;
  } catch {
    return null;
  }
}
