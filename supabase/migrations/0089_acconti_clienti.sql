-- Conti Clienti: acconti sul conto del cliente (sul totale dei rapportini già conteggiati), senza dover
-- scegliere quali rapportini sono pagati. "Da riscuotere" e soglia tengono conto degli acconti.
-- Quando l'ultimo rapportino conteggiato del cliente viene segnato pagato, gli acconti aperti si chiudono da soli.

create table if not exists public.acconti_clienti (
  id          bigserial primary key,
  cliente_id  bigint not null references public.clienti(id) on delete cascade,
  data        date not null default current_date,
  importo     numeric(12,2) not null check (importo > 0),
  note        text,
  chiuso_il   date,
  creato_il   timestamptz not null default now(),
  creato_da   uuid default auth.uid()
);
create index if not exists acconti_clienti_aperti_idx on public.acconti_clienti (cliente_id) where chiuso_il is null;

alter table public.acconti_clienti enable row level security;
drop policy if exists acconti_clienti_vedere on public.acconti_clienti;
drop policy if exists acconti_clienti_creare on public.acconti_clienti;
drop policy if exists acconti_clienti_modificare on public.acconti_clienti;
drop policy if exists acconti_clienti_eliminare on public.acconti_clienti;
create policy acconti_clienti_vedere on public.acconti_clienti for select using (public.puo('conti_clienti', 'vedere'));
create policy acconti_clienti_creare on public.acconti_clienti for insert
  with check (public.puo('conti_clienti', 'modificare') or public.puo('rapporti', 'modificare'));
create policy acconti_clienti_modificare on public.acconti_clienti for update
  using (public.puo('conti_clienti', 'modificare') or public.puo('rapporti', 'modificare'))
  with check (public.puo('conti_clienti', 'modificare') or public.puo('rapporti', 'modificare'));
create policy acconti_clienti_eliminare on public.acconti_clienti for delete
  using (public.puo('conti_clienti', 'modificare') or public.puo('rapporti', 'modificare'));
grant select, insert, update, delete on public.acconti_clienti to authenticated;
grant usage, select on sequence public.acconti_clienti_id_seq to authenticated;

-- Conto saldato: pagato l'ultimo rapportino conteggiato del cliente, gli acconti aperti si chiudono
create or replace function public.chiudi_acconti_saldati() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.pagata and not old.pagata and old.fatto_conto ilike 's%' and new.cliente_id is not null
     and not exists (select 1 from rapporti r
                     where r.cliente_id = new.cliente_id and r.id <> new.id and r.eliminato_il is null and not r.pagata
                       and r.fatto_conto ilike 's%' and r.data <= current_date and public.importo_rapporto(r) > 0) then
    update acconti_clienti set chiuso_il = current_date where cliente_id = new.cliente_id and chiuso_il is null;
  end if;
  return null;
end $$;

drop trigger if exists rapporti_chiudi_acconti on public.rapporti;
create trigger rapporti_chiudi_acconti
  after update of pagata on public.rapporti
  for each row execute function public.chiudi_acconti_saldati();

-- Elenco dei conti, ora con gli acconti aperti (la soglia guarda quello che resta da riscuotere)
drop function if exists public.conti_clienti();
create function public.conti_clienti()
returns table (cliente_id bigint, cliente text, telefono text, rapporti int, totale numeric, non_approvato numeric, conteggiato numeric,
               conteggiato_dal date, dal date, al date, soglia numeric, soglia_personale boolean, oltre boolean, acconti numeric)
language sql stable security definer set search_path = public as $$
  with conti as (
    select c.id, c.nome, coalesce(nullif(c.cellulare, ''), c.telefono) as tel, count(*)::int as n, sum(public.importo_rapporto(r)) as totale,
           sum(coalesce(r.totale_non_approvato, 0)) as non_approvato,
           coalesce(sum(public.importo_rapporto(r)) filter (where r.fatto_conto ilike 's%'), 0) as conteggiato,
           min(r.conteggiato_il) filter (where r.fatto_conto ilike 's%') as conteggiato_dal,
           min(r.data) as dal, max(r.data) as al,
           coalesce(c.soglia_conto, public.soglia_conto_predefinita()) as soglia, c.soglia_conto is not null as personale,
           coalesce((select sum(a.importo) from acconti_clienti a where a.cliente_id = c.id and a.chiuso_il is null), 0) as acconti
    from rapporti r
    join clienti c on c.id = r.cliente_id
    where public.puo('conti_clienti', 'vedere')
      and r.eliminato_il is null and not r.pagata and r.data <= current_date
      and (public.importo_rapporto(r) > 0 or coalesce(r.totale_non_approvato, 0) > 0)
    group by c.id
  )
  select id, nome, tel, n, totale, non_approvato, conteggiato, conteggiato_dal, dal, al, soglia, personale,
         totale - acconti > soglia, acconti
  from conti
  order by totale - acconti desc
$$;

grant execute on function public.conti_clienti() to authenticated;

-- Avviso di soglia (notifica agli amministratori): anche qui conta quello che resta dopo gli acconti
create or replace function public.conti_da_avvisare()
returns table (cliente_id bigint, cliente text, totale numeric, soglia numeric)
language plpgsql security definer set search_path = public as $$
begin
  update clienti c set conto_avvisato_il = null
  where c.conto_avvisato_il is not null and coalesce((
    select sum(public.importo_rapporto(r)) from rapporti r
    where r.cliente_id = c.id and r.eliminato_il is null and not r.pagata and r.data <= current_date), 0)
    - coalesce((select sum(a.importo) from acconti_clienti a where a.cliente_id = c.id and a.chiuso_il is null), 0)
    <= coalesce(c.soglia_conto, public.soglia_conto_predefinita());
  return query
  with oltre as (
    select c.id, c.nome,
           sum(public.importo_rapporto(r)) - coalesce((select sum(a.importo) from acconti_clienti a where a.cliente_id = c.id and a.chiuso_il is null), 0) as tot,
           coalesce(c.soglia_conto, public.soglia_conto_predefinita()) as sog
    from clienti c join rapporti r on r.cliente_id = c.id
    where c.conto_avvisato_il is null and r.eliminato_il is null and not r.pagata and r.data <= current_date
    group by c.id
  ), segnati as (
    update clienti c set conto_avvisato_il = now() from oltre o where c.id = o.id and o.tot > o.sog returning c.id
  )
  select o.id, o.nome, o.tot, o.sog from oltre o join segnati s on s.id = o.id;
end $$;

revoke execute on function public.conti_da_avvisare() from public, anon, authenticated;
grant execute on function public.conti_da_avvisare() to service_role;

notify pgrst, 'reload schema';
