-- =====================================================================
-- 0087: diritto di chiamata personalizzato per cliente (accordi presi).
-- Per ogni cliente un accordo: prezzo fisso, sconto in % sul prezzo della fascia, oppure gratis.
-- Facoltativa la data di scadenza: dopo quella data torna il calcolo normale per distanza.
-- Lo leggono tutti quelli che fanno i rapportini; lo decide solo l'admin. Si può eseguire anche più volte.
-- =====================================================================
create table if not exists public.accordi_chiamata (
  cliente_id  bigint primary key references public.clienti(id) on delete cascade,
  modo        text not null default 'fisso' check (modo in ('fisso', 'sconto', 'gratis')),
  importo     numeric(10,2) not null default 0,   -- prezzo fisso (modo 'fisso')
  sconto      numeric(5,2) not null default 0 check (sconto between 0 and 100),  -- % di sconto (modo 'sconto')
  note        text,                                -- es. "contratto manutenzione 2026"
  scade_il    date,
  creato_il   timestamptz not null default now(),
  modificato_il timestamptz not null default now()
);
alter table public.accordi_chiamata enable row level security;
drop policy if exists accordi_chiamata_lettura on public.accordi_chiamata;
create policy accordi_chiamata_lettura on public.accordi_chiamata for select using (public.mfa_ok());
drop policy if exists accordi_chiamata_admin on public.accordi_chiamata;
create policy accordi_chiamata_admin on public.accordi_chiamata for all using (public.is_admin()) with check (public.is_admin());
notify pgrst, 'reload schema';
