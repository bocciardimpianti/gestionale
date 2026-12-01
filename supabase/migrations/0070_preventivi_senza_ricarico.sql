-- Preventivi: casella "Ricarico sui materiali". Con senza_ricarico = true i materiali sono a prezzo base
-- (il ricarico di ogni riga resta salvato e torna a valere togliendo l'esclusione).
alter table public.preventivi add column if not exists senza_ricarico boolean not null default false;
