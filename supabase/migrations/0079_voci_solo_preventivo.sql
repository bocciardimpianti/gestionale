-- Preventivi: voci descrittive scritte a mano che valgono solo per quel preventivo (non vanno in magazzino).
alter table public.righe_preventivo add column if not exists solo_preventivo boolean not null default false;
