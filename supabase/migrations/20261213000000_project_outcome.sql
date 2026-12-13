-- Ergebnis eines abgeschlossenen Projekts: 'success' = erfolgreich, null = nur archiviert
alter table public.projects
  add column if not exists outcome text check (outcome in ('success'));
