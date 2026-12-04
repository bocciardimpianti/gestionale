-- Preventivi fornitori: quali file ogni utente ha già visto (numerino dei nuovi sulle cartelle, nel menu e in alto).
-- Contano come "nuovi" solo i file arrivati negli ultimi 30 giorni e non ancora aperti dall'utente.
create table if not exists public.progetti_visti (
  utente uuid not null default auth.uid(),
  progetto_id bigint not null references public.progetti_file(id) on delete cascade,
  visto_il timestamptz not null default now(),
  primary key (utente, progetto_id)
);
alter table public.progetti_visti enable row level security;
drop policy if exists progetti_visti_miei on public.progetti_visti;
create policy progetti_visti_miei on public.progetti_visti for all using (utente = auth.uid()) with check (utente = auth.uid());

-- Quanti preventivi dei fornitori l'utente non ha ancora visto
create or replace function public.preventivi_fornitori_nuovi() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from progetti_file f
  where public.puo('clienti', 'vedere')
    and f.categoria = 'Preventivi da fornitori' and f.stato <> 'scartato'
    and f.creato_il > now() - interval '30 days'
    and not exists (select 1 from progetti_visti v where v.progetto_id = f.id and v.utente = auth.uid())
$$;
grant execute on function public.preventivi_fornitori_nuovi() to authenticated;

notify pgrst, 'reload schema';
