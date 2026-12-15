-- Rapportini: due video dell'intervento (max 30 secondi l'uno, controllato dall'app). Si può eseguire anche più volte.
-- I file vanno nello stesso archivio privato "rapporti" delle foto, con gli stessi permessi.
alter table public.rapporti add column if not exists video1 text;
alter table public.rapporti add column if not exists video2 text;
notify pgrst, 'reload schema';
