"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { shiftOutOfAbsences } from "@/lib/absences";
import { requireSession } from "@/lib/data";
import { serverToday } from "@/lib/today";
import { addDays, isISODate } from "@/lib/dates";
import { CRITICAL_BUFFER_DAYS, nextDueDate, RECUR_FROM_DONE_AREA } from "@/lib/logic";
import { ipaSchedule } from "@/lib/ipa";
import type { Absence, Item, ProjectStatus, RecurUnit } from "@/lib/types";

const RECUR_UNITS: RecurUnit[] = ["day", "week", "month", "year"];
const STATUSES: ProjectStatus[] = ["green", "amber", "red"];

function str(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}
function optStr(fd: FormData, key: string): string | null {
  return str(fd, key) || null;
}
function optInt(fd: FormData, key: string, min = 0): number | null {
  const v = str(fd, key);
  if (v === "") return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n >= min ? n : null;
}
function date(fd: FormData, key: string): string {
  const v = str(fd, key);
  if (!isISODate(v)) throw new Error("Ungültiges Datum");
  return v;
}
function optDate(fd: FormData, key: string): string | null {
  const v = str(fd, key);
  return v && isISODate(v) ? v : null;
}
function safeBack(fd: FormData): string {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.startsWith("//") ? b : "/";
}

function itemFields(fd: FormData) {
  const title = str(fd, "title");
  if (!title) throw new Error("Titel fehlt");
  const unit = str(fd, "recur_unit") as RecurUnit;
  const every = optInt(fd, "recur_every", 1);
  const recurring = every != null && RECUR_UNITS.includes(unit);
  // Kritisch: Fälligkeit eine Woche vor der echten Frist
  const deadline = fd.get("critical") === "on" ? optDate(fd, "deadline") : null;
  return {
    title,
    area_id: str(fd, "area_id"),
    type_id: optStr(fd, "type_id"),
    project_id: optStr(fd, "project_id"),
    module_id: optStr(fd, "module_id"),
    deadline,
    due_date: deadline ? addDays(deadline, -CRITICAL_BUFFER_DAYS) : date(fd, "due_date"),
    lead_days: optInt(fd, "lead_days"),
    note: optStr(fd, "note"),
    recur_every: recurring ? every : null,
    recur_unit: recurring ? unit : null,
  };
}

function refresh() {
  revalidatePath("/", "layout");
}

// ---------- Eintraege ----------

type Supabase = Awaited<ReturnType<typeof requireSession>>["supabase"];

async function activeAbsences(supabase: Supabase): Promise<Absence[]> {
  const { data, error } = await supabase.from("absences").select("*").gte("end_date", await serverToday());
  return error ? [] : (data as Absence[]);
}

export async function createItem(fd: FormData) {
  const { supabase } = await requireSession();
  const fields = itemFields(fd);
  // Wiederkehrende Aufgaben nicht in eine Abwesenheit legen
  if (fields.recur_every) fields.due_date = shiftOutOfAbsences(fields.due_date, await activeAbsences(supabase));
  const { error } = await supabase.from("items").insert(fields);
  if (error) throw new Error(error.message);
  refresh();
}

export async function updateItem(id: string, fd: FormData) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("items").update(itemFields(fd)).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
  redirect(safeBack(fd));
}

export async function deleteItem(id: string, fd: FormData) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("items").delete().eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
  redirect(safeBack(fd));
}

/** Erledigt. Bei Wiederholung wird der naechste Eintrag ab heute (Erledigt-Datum) berechnet. */
export async function completeItem(id: string) {
  const { supabase } = await requireSession();
  const { data, error } = await supabase.from("items").select("*").eq("id", id).single();
  if (error || !data) throw new Error(error?.message ?? "Nicht gefunden");
  const item = data as Item;
  if (item.done_at) return;

  const { error: upErr } = await supabase
    .from("items")
    .update({ done_at: new Date().toISOString() })
    .eq("id", id);
  if (upErr) throw new Error(upErr.message);

  if (item.recur_every && item.recur_unit) {
    const { data: area } = await supabase.from("areas").select("code").eq("id", item.area_id).maybeSingle();
    const fromDone = area?.code === RECUR_FROM_DONE_AREA;
    const { error: insErr } = await supabase.from("items").insert({
      area_id: item.area_id,
      type_id: item.type_id,
      project_id: item.project_id,
      parent_id: item.id,
      title: item.title,
      note: item.note,
      lead_days: item.lead_days,
      recur_every: item.recur_every,
      recur_unit: item.recur_unit,
      module_id: item.module_id ?? null,
      due_date: shiftOutOfAbsences(
        nextDueDate(item.due_date, item.recur_every, item.recur_unit, await serverToday(), fromDone),
        await activeAbsences(supabase),
      ),
    });
    if (insErr) throw new Error(insErr.message);
  }
  refresh();
}

/** Rueckgaengig: wieder offen, eine automatisch erzeugte Folge wird entfernt. */
export async function restoreItem(id: string) {
  const { supabase } = await requireSession();
  await supabase.from("items").delete().eq("parent_id", id).is("done_at", null);
  const { error } = await supabase.from("items").update({ done_at: null }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

// ---------- Projekte ----------

export async function createProject(fd: FormData) {
  const { supabase } = await requireSession();
  const title = str(fd, "title");
  if (!title) throw new Error("Titel fehlt");
  const { error } = await supabase.from("projects").insert({ title, area_id: str(fd, "area_id") });
  if (error) throw new Error(error.message);
  refresh();
}

export async function updateProject(id: string, fd: FormData) {
  const { supabase } = await requireSession();
  const title = str(fd, "title");
  if (!title) return;
  const { error } = await supabase.from("projects").update({ title }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Meilenstein = Eintrag vom Typ "Projekt-Meilenstein", verknuepft mit dem Projekt. */
export async function createMilestone(projectId: string, fd: FormData) {
  const { supabase } = await requireSession();
  const title = str(fd, "title");
  if (!title) throw new Error("Titel fehlt");
  const { data: project, error: pErr } = await supabase.from("projects").select("area_id").eq("id", projectId).single();
  if (pErr || !project) throw new Error(pErr?.message ?? "Projekt nicht gefunden");
  const { data: type } = await supabase.from("item_types").select("id").eq("name", "Projekt-Meilenstein").maybeSingle();
  const given = date(fd, "due_date");
  const critical = fd.get("critical") === "on";
  const { error } = await supabase.from("items").insert({
    title,
    deadline: critical ? given : null,
    due_date: critical ? addDays(given, -CRITICAL_BUFFER_DAYS) : given,
    area_id: project.area_id,
    project_id: projectId,
    type_id: type?.id ?? null,
  });
  if (error) throw new Error(error.message);
  refresh();
}

export async function setProjectStatus(id: string, status: ProjectStatus) {
  if (!STATUSES.includes(status)) return;
  const { supabase } = await requireSession();
  const { error } = await supabase.from("projects").update({ status }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Projekt abschliessen; success = erfolgreich (erscheint in den Erfolgen). */
export async function archiveProject(id: string, success = false) {
  const { supabase } = await requireSession();
  const { error } = await supabase
    .from("projects")
    .update({ archived_at: new Date().toISOString(), outcome: success ? "success" : null })
    .eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Ergebnis eines abgeschlossenen Projekts nachtraeglich setzen. */
export async function setProjectOutcome(id: string, success: boolean) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("projects").update({ outcome: success ? "success" : null }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Abgeschlossenes Projekt wieder aktiv machen. */
export async function reopenProject(id: string) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("projects").update({ archived_at: null, outcome: null }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

// ---------- Einstellungen ----------

export async function updateTypeLead(id: string, fd: FormData) {
  const { supabase } = await requireSession();
  const lead = optInt(fd, "lead_days");
  const name = str(fd, "name");
  if (lead == null || !name) return;
  const { error } = await supabase.from("item_types").update({ lead_days: lead, name }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

export async function createType(fd: FormData) {
  const { supabase } = await requireSession();
  const name = str(fd, "name");
  const lead = optInt(fd, "lead_days") ?? 0;
  if (!name) return;
  const { error } = await supabase.from("item_types").insert({ name, lead_days: lead, sort: 100 });
  if (error) throw new Error(error.message);
  refresh();
}

export async function renameArea(id: string, fd: FormData) {
  const { supabase } = await requireSession();
  const name = str(fd, "name");
  if (!name) return;
  const { error } = await supabase.from("areas").update({ name }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

// ---------- Abwesenheiten ----------

/** Neue Abwesenheit. Offene wiederkehrende Aufgaben in diesem Zeitraum werden auf danach verschoben. */
export async function createAbsence(fd: FormData) {
  const { supabase } = await requireSession();
  const start = date(fd, "start_date");
  let end = date(fd, "end_date");
  if (end < start) end = start;
  const { error } = await supabase
    .from("absences")
    .insert({ title: str(fd, "title") || "Abwesend", start_date: start, end_date: end });
  if (error) throw new Error(error.message);

  const absences = await activeAbsences(supabase);
  const { data: affected } = await supabase
    .from("items")
    .select("id, due_date")
    .is("done_at", null)
    .not("recur_every", "is", null)
    .gte("due_date", start)
    .lte("due_date", end);
  for (const it of (affected ?? []) as Pick<Item, "id" | "due_date">[]) {
    await supabase
      .from("items")
      .update({ due_date: shiftOutOfAbsences(it.due_date, absences) })
      .eq("id", it.id);
  }
  refresh();
}

export async function deleteAbsence(id: string) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("absences").delete().eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

// ---------- IPA ----------

/** Neuer IPA-Kandidat: alle Fixpunkte werden als Eintraege im Bereich IPA angelegt. */
export async function createIpaCandidate(fd: FormData) {
  const { supabase } = await requireSession();
  const code = str(fd, "code").toUpperCase();
  if (!code) throw new Error("Kürzel fehlt");
  const start = date(fd, "start_date");
  const profession = str(fd, "profession") === "ict" ? "ict" : "informatiker";
  const end = profession === "ict" ? start : date(fd, "end_date");
  if (end < start) throw new Error("Ende liegt vor dem Start");
  const presentation = profession === "ict" ? null : optDate(fd, "presentation_date");

  const { data: cand, error } = await supabase
    .from("ipa_candidates")
    .insert({ code, profession, start_date: start, end_date: end, presentation_date: presentation })
    .select("id")
    .single();
  if (error || !cand) throw new Error(error?.message ?? "Speichern fehlgeschlagen");

  const [{ data: areas }, { data: types }] = await Promise.all([
    supabase.from("areas").select("id, code").order("sort"),
    supabase.from("item_types").select("id, name"),
  ]);
  const areaId = (areas ?? []).find((a) => a.code === "IPA")?.id ?? areas?.[0]?.id;
  const typeId = (name: string) => (types ?? []).find((t) => t.name === name)?.id ?? null;

  const rows = ipaSchedule(profession, code, start, end, presentation).map((p) => ({
    area_id: areaId,
    type_id: typeId(p.type),
    ipa_candidate_id: cand.id,
    title: p.title,
    due_date: p.date,
    lead_days: p.lead,
  }));
  const { error: insErr } = await supabase.from("items").insert(rows);
  if (insErr) throw new Error(insErr.message);
  refresh();
}

export async function deleteIpaCandidate(id: string) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("ipa_candidates").delete().eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

// ---------- Schiedsrichter ----------

export async function createReferee(fd: FormData) {
  const { supabase } = await requireSession();
  const name = str(fd, "name");
  const kind = str(fd, "kind") === "mini" ? "mini" : "verein";
  if (!name) return;
  const { error } = await supabase.from("referees").insert({ name, kind });
  if (error) throw new Error(error.message);
  refresh();
}

export async function deleteReferee(id: string) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("referees").delete().eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Kontingent fuer ein Kalenderjahr als erreicht / nicht erreicht markieren. */
const QUOTA_STATUSES = ["open", "on_track", "paused", "reached"] as const;

/** Status eines Vereins-SR fuer ein Kalenderjahr (zaehlt fuer die folgende Saison). */
export async function setRefereeStatus(refereeId: string, year: number, status: string) {
  if (!QUOTA_STATUSES.includes(status as (typeof QUOTA_STATUSES)[number])) return;
  const { supabase } = await requireSession();
  const { error } = await supabase
    .from("referee_quota")
    .upsert({ referee_id: refereeId, year, status }, { onConflict: "referee_id,year" });
  if (error) throw new Error(error.message);
  refresh();
}

/** Bemerkung, z.B. Grund fuer "Pausiert". */
export async function setRefereeNote(refereeId: string, year: number, fd: FormData) {
  const { supabase } = await requireSession();
  const { error } = await supabase
    .from("referee_quota")
    .upsert({ referee_id: refereeId, year, note: optStr(fd, "note") }, { onConflict: "referee_id,year" });
  if (error) throw new Error(error.message);
  refresh();
}

/**
 * Neuling markieren: Kurs im Winter/Fruehling, 5 Spiele, zaehlt fuer den Saisonstart.
 * Nur fuer Personen, die in keinem frueheren Jahr als SR gefuehrt wurden.
 */
export async function setRefereeNewcomer(refereeId: string, year: number, newcomer: boolean) {
  const { supabase } = await requireSession();
  if (newcomer) {
    const { data: prev } = await supabase
      .from("referee_quota")
      .select("id")
      .eq("referee_id", refereeId)
      .lt("year", year)
      .neq("status", "open")
      .limit(1);
    if (prev?.length) throw new Error("War bereits Schiedsrichter und kann nicht als Neuling zählen.");
  }
  const { error } = await supabase
    .from("referee_quota")
    .upsert({ referee_id: refereeId, year, newcomer }, { onConflict: "referee_id,year" });
  if (error) throw new Error(error.message);
  refresh();
}

/** Ziel: Anzahl Mannschaften fuer die Saison, die auf dieses Kalenderjahr folgt. */
export async function setSeasonTarget(year: number, fd: FormData) {
  const { supabase } = await requireSession();
  const teams = optInt(fd, "teams");
  if (teams == null) {
    await supabase.from("referee_season_target").delete().eq("year", year);
  } else {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("referee_season_target")
      .upsert({ user_id: auth.user?.id, year, teams }, { onConflict: "user_id,year" });
    if (error) throw new Error(error.message);
  }
  refresh();
}

/** Neuen SR direkt als Neuling fuer diese Saison anlegen. */
export async function createNewcomer(year: number, fd: FormData) {
  const { supabase } = await requireSession();
  const name = str(fd, "name");
  if (!name) return;
  if (fd.get("never_before") !== "on") throw new Error("Nur für Personen, die vorher keine Schiedsrichter waren.");
  const { data: ref, error } = await supabase.from("referees").insert({ name, kind: "verein" }).select("id").single();
  if (error || !ref) throw new Error(error?.message ?? "Speichern fehlgeschlagen");
  const { error: qErr } = await supabase
    .from("referee_quota")
    .insert({ referee_id: ref.id, year, newcomer: true, status: "open", note: optStr(fd, "note") });
  if (qErr) throw new Error(qErr.message);
  refresh();
}

// ---------- Outlook ----------

export async function disconnectOutlook() {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("oauth_tokens").delete().not("user_id", "is", null);
  if (error) throw new Error(error.message);
  refresh();
}

/** Zuordnung einer Outlook-Kategorie zu einem Bereich speichern. */
export async function saveCalendarCategory(fd: FormData) {
  const { supabase } = await requireSession();
  const { data: auth } = await supabase.auth.getUser();
  const areaId = str(fd, "area_id");
  const { error } = await supabase.from("calendar_categories").upsert(
    {
      user_id: auth.user?.id,
      category: str(fd, "category"),
      area_id: areaId && areaId !== "hidden" ? areaId : null,
      hidden: areaId === "hidden",
      in_timeline: fd.get("in_timeline") === "on",
      lead_days: optInt(fd, "lead_days") ?? 0,
    },
    { onConflict: "user_id,category" },
  );
  if (error) throw new Error(error.message);
  refresh();
}

// ---------- Studium: Faecher ----------

export async function createModule(fd: FormData) {
  const { supabase } = await requireSession();
  const name = str(fd, "name");
  if (!name) return;
  const { error } = await supabase
    .from("study_modules")
    .insert({ name, semester: optStr(fd, "semester"), sort: 100 });
  if (error) throw new Error(error.message);
  refresh();
}

export async function renameModule(id: string, fd: FormData) {
  const { supabase } = await requireSession();
  const name = str(fd, "name");
  if (!name) return;
  const { error } = await supabase.from("study_modules").update({ name }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Fach abschliessen (z.B. Semesterende): verschwindet aus Auswahl und Uebersicht. */
export async function archiveModule(id: string) {
  const { supabase } = await requireSession();
  const { error } = await supabase
    .from("study_modules")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

// ---------- Heute-Liste ----------

/** Eintrag auf die Heute-Liste setzen oder wieder entfernen. */
export async function setPlannedToday(id: string, plan: boolean) {
  const { supabase } = await requireSession();
  const { error } = await supabase
    .from("items")
    .update({ planned_for: plan ? await serverToday() : null })
    .eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Termin vorbereiten (Outlook oder Cockpit): Aufgabe "Vorbereiten: ..." fuer heute, faellig am Termin. */
export async function prepareEvent(title: string, areaId: string, eventDate: string) {
  const { supabase } = await requireSession();
  const today = await serverToday();
  const prepTitle = `Vorbereiten: ${title}`;
  // Gibt es die Vorbereitung schon (offen), wird sie nur auf heute gesetzt
  const { data: existing } = await supabase
    .from("items")
    .select("id")
    .eq("title", prepTitle)
    .eq("area_id", areaId)
    .is("done_at", null)
    .limit(1);
  if (existing?.length) {
    await supabase.from("items").update({ planned_for: today }).eq("id", existing[0].id);
    refresh();
    return;
  }
  const { data: type } = await supabase.from("item_types").select("id").eq("name", "Aufgabe").maybeSingle();
  const { error } = await supabase.from("items").insert({
    title: prepTitle,
    area_id: areaId,
    type_id: type?.id ?? null,
    due_date: eventDate < today ? today : eventDate,
    planned_for: today,
  });
  if (error) throw new Error(error.message);
  refresh();
}

/** Reihenfolge der Heute-Liste speichern (ids von oben nach unten). Wirft nie, damit die Seite nicht abstuerzt. */
export async function reorderToday(ids: string[]): Promise<{ ok: boolean; error?: string }> {
  try {
    const { supabase } = await requireSession();
    const valid = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200);
    const results = await Promise.all(
      valid.map((id, index) => supabase.from("items").update({ today_order: index }).eq("id", id)),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      console.error("reorderToday:", failed.error.message);
      return { ok: false, error: failed.error.message };
    }
    refresh();
    return { ok: true };
  } catch (e) {
    console.error("reorderToday:", e);
    return { ok: false, error: e instanceof Error ? e.message : "Unbekannter Fehler" };
  }
}

// ---------- Mitnehmen-Liste ----------

/** Neue Punkte; mehrere auf einmal mit Komma oder Zeilenumbruch getrennt. */
export async function addPackItems(absenceId: string, fd: FormData) {
  const { supabase } = await requireSession();
  const titles = str(fd, "title")
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 50);
  if (!titles.length) return;
  const { error } = await supabase
    .from("absence_items")
    .insert(titles.map((title) => ({ absence_id: absenceId, title })));
  if (error) throw new Error(error.message);
  refresh();
}

export async function togglePackItem(id: string, checked: boolean) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("absence_items").update({ checked }).eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

export async function deletePackItem(id: string) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("absence_items").delete().eq("id", id);
  if (error) throw new Error(error.message);
  refresh();
}

/** Liste einer frueheren Abwesenheit uebernehmen (nicht abgehakt, ohne Doppelte). */
export async function copyPackList(fromId: string, toId: string) {
  const { supabase } = await requireSession();
  const [{ data: source }, { data: existing }] = await Promise.all([
    supabase.from("absence_items").select("title").eq("absence_id", fromId).order("created_at"),
    supabase.from("absence_items").select("title").eq("absence_id", toId),
  ]);
  const have = new Set((existing ?? []).map((r) => r.title.toLowerCase()));
  const rows = (source ?? [])
    .filter((r) => !have.has(r.title.toLowerCase()))
    .map((r) => ({ absence_id: toId, title: r.title }));
  if (rows.length) {
    const { error } = await supabase.from("absence_items").insert(rows);
    if (error) throw new Error(error.message);
  }
  refresh();
}

/** Alle Haekchen entfernen (z.B. fuer die Rueckreise). */
export async function resetPackList(absenceId: string) {
  const { supabase } = await requireSession();
  const { error } = await supabase.from("absence_items").update({ checked: false }).eq("absence_id", absenceId);
  if (error) throw new Error(error.message);
  refresh();
}
