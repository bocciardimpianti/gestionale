-- =====================================================================
-- Rapportino collegato al DDT riga per riga: il conto del DDT segue la quantità vera
-- del rapportino (anche se la si cambia dopo) e si vede mentre si modifica.
-- Serve lo script 0095. Si può rieseguire.
-- =====================================================================

alter table public.righe_rapporto add column if not exists riga_ddt_id bigint references public.righe_ddt_acquisto(id) on delete set null;
create index if not exists righe_rapporto_riga_ddt_idx on public.righe_rapporto (riga_ddt_id) where riga_ddt_id is not null;

-- Quanto di una riga di DDT è usato fuori da un rapportino (p_escludi) + spostato in magazzino
create or replace function public.prese_riga_ddt_fuori(p_riga bigint, p_escludi bigint)
returns table (quantita numeric, dove text)
language sql stable security definer set search_path = public as $$
  with usi as (
    -- righe dei rapportini collegate a questa riga del DDT
    select r.id as rid, r.numero, r.data, r.cliente_id, r.tecnico_id, sum(coalesce(rr.quantita, 0)) as q
    from righe_rapporto rr
    join rapporti r on r.id = rr.rapporto_id and r.eliminato_il is null
    where rr.riga_ddt_id = p_riga and (p_escludi is null or r.id <> p_escludi)
    group by r.id
    union all
    -- prese registrate prima del collegamento riga per riga
    select r.id, r.numero, r.data, r.cliente_id, r.tecnico_id, p.quantita
    from prelievi_ddt p
    join rapporti r on r.id = p.rapporto_id and r.eliminato_il is null
    join righe_ddt_acquisto d on d.id = p.riga_ddt_id
    where p.riga_ddt_id = p_riga and (p_escludi is null or r.id <> p_escludi)
      and not exists (select 1 from righe_rapporto x where x.rapporto_id = r.id and x.riga_ddt_id = p_riga)
      and exists (select 1 from righe_rapporto rr where rr.rapporto_id = r.id
                  and (rr.materiale_id = d.materiale_id
                       or (d.materiale_id is null and lower(trim(rr.descrizione)) = lower(trim(d.descrizione)))))
  ), m as (select coalesce(sum(quantita), 0) as q from resti_ddt_magazzino where riga_ddt_id = p_riga)
  select (select coalesce(sum(u.q), 0) from usi u) + m.q,
         nullif(concat_ws('; ',
           (select string_agg(format('rapportino n. %s del %s – %s%s', coalesce(u.numero::text, '?'), to_char(u.data, 'DD/MM/YYYY'),
                                     coalesce(c.nome, 'cliente?'), coalesce(' (' || t.nome || ')', '')), '; ' order by u.data, u.rid)
            from usi u left join clienti c on c.id = u.cliente_id left join tecnici t on t.id = u.tecnico_id),
           case when m.q > 0 then replace(trim_scale(m.q)::text, '.', ',') || ' spostati in magazzino' end), '')
  from m
$$;
revoke execute on function public.prese_riga_ddt_fuori(bigint, bigint) from public, anon, authenticated;

create or replace function public.prese_riga_ddt(p_riga bigint)
returns table (quantita numeric, dove text)
language sql stable security definer set search_path = public as $$
  select * from public.prese_riga_ddt_fuori(p_riga, null)
$$;

-- Per il rapportino aperto: per ogni riga di DDT collegata, quanto è arrivato e quanto è usato altrove
create or replace function public.stato_righe_ddt(p_ids bigint[], p_rapporto bigint default null)
returns table (id bigint, quantita numeric, altrove numeric, unita_misura text, ddt text)
language sql stable security definer set search_path = public as $$
  select r.id, r.quantita, pr.quantita, r.unita_misura,
         coalesce(f.nome, 'DDT') || ' n. ' || coalesce(d.numero_ddt, '?') || ' del ' || to_char(d.data, 'DD/MM/YYYY')
  from righe_ddt_acquisto r
  join ddt_acquisto d on d.id = r.ddt_id
  left join fornitori f on f.id = d.fornitore_id
  cross join lateral public.prese_riga_ddt_fuori(r.id, p_rapporto) pr
  where (public.puo('rapporti', 'vedere') or public.puo('ddt_acquisto', 'vedere'))
    and r.id = any(p_ids)
$$;
grant execute on function public.stato_righe_ddt(bigint[], bigint) to authenticated;

-- Le prese delle righe collegate si leggono dal rapportino: qui si registrano solo le altre e il resto in magazzino
create or replace function public.registra_prelievi_ddt(p_rapporto bigint, p_righe jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.puo('rapporti', 'creare') or public.puo('rapporti', 'modificare')) then
    raise exception 'Non hai il permesso di modificare i rapportini';
  end if;
  if not exists (select 1 from rapporti where id = p_rapporto) then
    raise exception 'Rapportino non trovato';
  end if;
  insert into prelievi_ddt (riga_ddt_id, rapporto_id, quantita)
  select (e->>'riga_ddt_id')::bigint, p_rapporto, sum(coalesce((e->>'quantita')::numeric, 0))
  from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) e
  where coalesce((e->>'quantita')::numeric, 0) > 0
    and exists (select 1 from righe_ddt_acquisto r where r.id = (e->>'riga_ddt_id')::bigint)
    and not exists (select 1 from righe_rapporto x where x.rapporto_id = p_rapporto and x.riga_ddt_id = (e->>'riga_ddt_id')::bigint)
  group by (e->>'riga_ddt_id')::bigint
  on conflict (riga_ddt_id, rapporto_id) do update set quantita = prelievi_ddt.quantita + excluded.quantita;
  insert into resti_ddt_magazzino (riga_ddt_id, quantita, rapporto_id)
  select (e->>'riga_ddt_id')::bigint, sum((e->>'in_magazzino')::numeric), p_rapporto
  from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) e
  where coalesce((e->>'in_magazzino')::numeric, 0) > 0
    and exists (select 1 from righe_ddt_acquisto r where r.id = (e->>'riga_ddt_id')::bigint)
  group by (e->>'riga_ddt_id')::bigint
  on conflict (riga_ddt_id) do update set quantita = resti_ddt_magazzino.quantita + excluded.quantita, rapporto_id = excluded.rapporto_id;
  update ddt_acquisto set modificato_il = now()
  where eliminato_il is null and id in (
    select r.ddt_id from righe_ddt_acquisto r
    where r.id in (select (e->>'riga_ddt_id')::bigint from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) e));
end $$;

notify pgrst, 'reload schema';
