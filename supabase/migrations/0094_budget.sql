-- Budget dell'anno (sezione Consulente IA): voci di ricavi e costi mese per mese, per il grafico dell'andamento futuro.
-- Tipi di voce:
--   importi    = un importo per ogni mese (valori, 12 numeri: gennaio…dicembre)
--   dipendente = costo azienda al mese × mensilità / 12; le ore fatturabili al mese × tariffa diventano ricavo
--   ore        = ore vendute al mese × tariffa oraria (es. le ore dei titolari)
-- La vede e la modifica chi può vedere il Consulente IA.
create table if not exists public.budget_voci (
  id            bigint generated always as identity primary key,
  anno          int not null,
  gruppo        text not null check (gruppo in ('ricavi', 'personale', 'costi_fissi', 'materiali', 'altri_costi')),
  tipo          text not null default 'importi' check (tipo in ('importi', 'dipendente', 'ore')),
  nome          text not null,
  valori        numeric[] not null default array[0,0,0,0,0,0,0,0,0,0,0,0]::numeric[],
  costo_mese    numeric,
  mensilita     numeric,
  ore_mese      numeric,
  tariffa       numeric,
  dal_mese      int not null default 1 check (dal_mese between 1 and 12),
  al_mese       int not null default 12 check (al_mese between 1 and 12),
  ordine        int not null default 0,
  note          text,
  creato_da     uuid default auth.uid() references public.profili(id) on delete set null,
  creato_il     timestamptz not null default now(),
  modificato_il timestamptz not null default now()
);
create index if not exists budget_voci_anno_idx on public.budget_voci (anno, gruppo, ordine);

drop trigger if exists budget_voci_modificato_il on public.budget_voci;
create trigger budget_voci_modificato_il before update on public.budget_voci
  for each row execute function public.aggiorna_modificato_il();

alter table public.budget_voci enable row level security;
drop policy if exists budget_vedere on public.budget_voci;
drop policy if exists budget_scrivere on public.budget_voci;
create policy budget_vedere on public.budget_voci for select using (public.puo('consulente', 'vedere'));
create policy budget_scrivere on public.budget_voci for all using (public.puo('consulente', 'vedere')) with check (public.puo('consulente', 'vedere'));
grant select, insert, update, delete on public.budget_voci to authenticated;
