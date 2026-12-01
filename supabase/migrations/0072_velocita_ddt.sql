-- Velocità: elenco DDT (colonna "Nei rapportini") e ricerca dei materiali dentro i documenti.
-- Senza questi indici il caricamento completo dei DDT può superare il tempo massimo ("statement timeout").
-- Si può eseguire anche più volte.
create index if not exists prelievi_ddt_riga_idx on public.prelievi_ddt (riga_ddt_id);

-- Ricerca "Materiali dentro i DDT / rapportini / preventivi" (testo contenuto, anche a metà parola)
create extension if not exists pg_trgm;
create index if not exists righe_ddt_acquisto_descr_trgm on public.righe_ddt_acquisto using gin (descrizione gin_trgm_ops);
create index if not exists righe_rapporto_descr_trgm on public.righe_rapporto using gin (descrizione gin_trgm_ops);
create index if not exists righe_preventivo_descr_trgm on public.righe_preventivo using gin (descrizione gin_trgm_ops);
