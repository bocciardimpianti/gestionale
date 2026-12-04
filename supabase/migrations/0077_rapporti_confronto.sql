-- Confronta preventivi: rapportini aggiunti a mano al confronto (vecchi interventi senza "Rif. Preventivo" collegato).
alter table public.preventivi add column if not exists rapporti_confronto jsonb not null default '[]'::jsonb;
