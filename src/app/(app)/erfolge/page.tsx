import Link from "next/link";
import { reopenProject, setProjectOutcome } from "@/app/actions";
import { AreaChip } from "@/components/AreaChip";
import { SubmitButton } from "@/components/SubmitButton";
import { areaColor } from "@/lib/areaColors";
import { loadCockpit, loadYearReview } from "@/lib/data";
import { formatShort } from "@/lib/dates";
import { serverToday } from "@/lib/today";

export default async function SuccessPage({ searchParams }: { searchParams: Promise<{ jahr?: string }> }) {
  const { jahr } = await searchParams;
  const today = await serverToday();
  const currentYear = Number(today.slice(0, 4));
  const year = Math.min(currentYear, Number(jahr) || currentYear);
  const [{ areas }, review] = await Promise.all([loadCockpit(), loadYearReview(year)]);

  const successes = review.projects.filter((p) => p.outcome === "success");
  const others = review.projects.filter((p) => p.outcome !== "success");
  const code = (id: string) => areas.find((a) => a.id === id)?.code ?? "";
  const totalDone = Object.values(review.doneByArea).reduce((a, b) => a + b, 0) + review.milestonesDone;
  const maxDone = Math.max(1, ...Object.values(review.doneByArea));
  const areaRows = areas
    .map((a) => ({ area: a, count: review.doneByArea[a.id] ?? 0 }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);

  const stats = [
    { label: "Projekte erfolgreich", value: successes.length, color: "#12a26a" },
    { label: "Meilensteine erreicht", value: review.milestonesDone, color: "#7c5cff" },
    { label: "Aufgaben erledigt", value: totalDone - review.milestonesDone, color: "#0b8ad6" },
    ...(review.ipaCount ? [{ label: "IPAs betreut", value: review.ipaCount, color: "#0fb3a6" }] : []),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <Link href="/projekte" className="font-bold text-white/90">
            ‹ Projekte
          </Link>
          <h1 className="text-2xl font-black text-white drop-shadow-[0_1px_2px_rgba(10,60,110,0.35)]">
            🏆 Erfolge {year}
          </h1>
        </div>
        <div className="flex gap-3 text-sm font-bold text-white">
          <Link href={`?jahr=${year - 1}`}>‹ {year - 1}</Link>
          {year < currentYear && <Link href={`?jahr=${year + 1}`}>{year + 1} ›</Link>}
        </div>
      </div>

      {/* Kennzahlen */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="instrument px-3 py-4 text-center">
            <div className="text-4xl font-black tabular-nums" style={{ color: s.color }}>
              {s.value}
            </div>
            <div className="label mt-1 text-[0.65rem]">{s.label}</div>
          </div>
        ))}
      </section>

      {/* Erfolgreiche Projekte */}
      <section className="instrument p-4">
        <h2 className="px-1 text-lg font-black">Erfolgreich abgeschlossen</h2>
        {successes.length ? (
          <ul className="mt-2 divide-y divide-line">
            {successes.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-green/12 text-xl">🏆</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-extrabold">{p.title}</div>
                  <div className="flex items-center gap-1.5 text-xs text-dim">
                    <AreaChip code={code(p.area_id)} />
                    <span>abgeschlossen {formatShort(p.archived_at!.slice(0, 10))}</span>
                  </div>
                </div>
                <form action={setProjectOutcome.bind(null, p.id, false)}>
                  <button className="text-xs font-bold text-dim" aria-label={`Erfolg entfernen: ${p.title}`}>
                    entfernen
                  </button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 px-1 text-sm text-dim">
            Noch keine erfolgreich abgeschlossenen Projekte in {year}. Schliesse ein Projekt über „Projekt bearbeiten“ ab.
          </p>
        )}
      </section>

      {/* Erledigt pro Bereich */}
      {areaRows.length > 0 && (
        <section className="instrument p-4">
          <h2 className="px-1 text-lg font-black">Erledigt pro Bereich</h2>
          <ul className="mt-3 space-y-2.5">
            {areaRows.map(({ area, count }) => (
              <li key={area.id} className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-2 text-sm">
                <span className="truncate font-semibold">{area.name}</span>
                <span className="h-3 overflow-hidden rounded-full bg-line/60">
                  <span
                    className="block h-full rounded-full"
                    style={{ width: `${(count / maxDone) * 100}%`, backgroundColor: areaColor(area.code) }}
                  />
                </span>
                <span className="text-right font-black tabular-nums">{count}</span>
              </li>
            ))}
          </ul>
          {review.absenceDays > 0 && (
            <p className="mt-3 px-1 text-xs text-dim">
              Dazu {review.absenceDays} Tage unterwegs (Abwesenheiten).
            </p>
          )}
        </section>
      )}

      {/* Archiviert ohne Erfolg */}
      {others.length > 0 && (
        <details className="instrument p-4">
          <summary className="cursor-pointer px-1 text-sm font-bold text-cyan">
            Archiviert ohne Erfolg ({others.length})
          </summary>
          <ul className="mt-2 divide-y divide-line">
            {others.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{p.title}</div>
                  <div className="flex items-center gap-1.5 text-xs text-dim">
                    <AreaChip code={code(p.area_id)} />
                    <span>archiviert {formatShort(p.archived_at!.slice(0, 10))}</span>
                  </div>
                </div>
                <form action={setProjectOutcome.bind(null, p.id, true)}>
                  <SubmitButton className="btn border-green px-3 py-1.5 text-xs text-green">🏆 Als Erfolg</SubmitButton>
                </form>
                <form action={reopenProject.bind(null, p.id)}>
                  <SubmitButton className="btn px-3 py-1.5 text-xs">Wieder öffnen</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
