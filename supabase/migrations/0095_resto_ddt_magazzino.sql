-- =====================================================================
-- "Aggiungi da DDT": quando nel rapportino si mette meno di quanto arrivato col DDT
-- (es. 250 m di cavo, usati 200) si sceglie se i 50 rimasti vanno in magazzino
-- o restano sul DDT (per un altro lavoro). Si vede sempre quanto è stato preso
-- e quanto rimane sul DDT. Serve lo script 0038. Si può rieseguire.
-- La giacenza non cambia: il materiale del DDT è già entrato in magazzino all'arrivo
-- e il rapportino ne scarica solo quello usato.
-- =====================================================================

create table if not exists public.resti_ddt_magazzino (
  riga_ddt_id  bigint primary key references public.righe_ddt_acquisto(id) on delete cascade,
  quantita     numeric(12,3) not null default 0,
  rapporto_id  bigint references public.rapporti(id) on delete set null,
  creato_da    uuid default auth.uid(),
  creato_il    timestamptz not null default now()
);
alter table public.resti_ddt_magazzino enable row level security;
drop policy if exists resti_ddt_admin on public.resti_ddt_magazzino;
create policy resti_ddt_admin on public.resti_ddt_magazzino for all using (public.is_admin()) with check (public.is_admin());

-- Quanto di una riga di DDT non è più disponibile: nei rapportini + spostato in magazzino
create or replace function public.prese_riga_ddt(p_riga bigint)
returns table (quantita numeric, dove text)
language sql stable security definer set search_path = public as $$
  with p as (
    select coalesce(sum(p.quantita), 0) as q,
           string_agg(format('rapportino n. %s del %s – %s%s',
                             coalesce(r.numero::text, '?'), to_char(r.data, 'DD/MM/YYYY'),
                             coalesce(c.nome, 'cliente?'), coalesce(' (' || t.nome || ')', '')), '; ' order by r.data, r.id) as dove
    from prelievi_ddt p
    join rapporti r on r.id = p.rapporto_id and r.eliminato_il is null
    join righe_ddt_acquisto d on d.id = p.riga_ddt_id
    left join clienti c on c.id = r.cliente_id
    left join tecnici t on t.id = r.tecnico_id
    where p.riga_ddt_id = p_riga
      and exists (select 1 from righe_rapporto rr where rr.rapporto_id = r.id
                  and (rr.materiale_id = d.materiale_id
                       or (d.materiale_id is null and lower(trim(rr.descrizione)) = lower(trim(d.descrizione)))))
  ), m as (select coalesce(sum(quantita), 0) as q from resti_ddt_magazzino where riga_ddt_id = p_riga)
  select p.q + m.q,
         nullif(concat_ws('; ', p.dove, case when m.q > 0 then replace(trim_scale(m.q)::text, '.', ',') || ' spostati in magazzino' end), '')
  from p, m
$$;

-- Dentro il DDT, per ogni materiale: dove è andato e quanto rimane sul DDT
create or replace function public.in_rapportini(r public.righe_ddt_acquisto)
returns text
language sql stable security definer set search_path = public as $$
  select case when pr.quantita > 0 then
    case when pr.quantita >= coalesce(r.quantita, 0) then '' else replace(trim_scale(pr.quantita)::text, '.', ',') || ' di ' || replace(trim_scale(r.quantita)::text, '.', ',') || ': ' end
    || coalesce(pr.dove, '')
    || case when pr.quantita < coalesce(r.quantita, 0) then ' — ' || replace(trim_scale(r.quantita - pr.quantita)::text, '.', ',') || ' rimasti sul DDT' else '' end
  end
  from public.prese_riga_ddt(r.id) pr
$$;

-- Materiali del DDT per il rapportino: anche quanto è stato spostato in magazzino
drop function if exists public.righe_ddt_per_rapportino(bigint);
create function public.righe_ddt_per_rapportino(p_ddt bigint)
returns table (id bigint, materiale_id bigint, codice_barre text, descrizione text, unita_misura text, quantita numeric,
               quantita_presa numeric, presa_in text, in_magazzino numeric)
language sql stable security definer set search_path = public as $$
  select r.id, r.materiale_id, r.codice_barre, r.descrizione, r.unita_misura, r.quantita, pr.quantita, pr.dove,
         (select m.quantita from resti_ddt_magazzino m where m.riga_ddt_id = r.id)
  from righe_ddt_acquisto r
  join ddt_acquisto d on d.id = r.ddt_id and d.eliminato_il is null
  cross join lateral public.prese_riga_ddt(r.id) pr
  where (public.puo('rapporti', 'creare') or public.puo('rapporti', 'modificare') or public.puo('ddt_acquisto', 'vedere'))
    and r.ddt_id = p_ddt and not r.servizio
  order by r.ordine, r.id
$$;
grant execute on function public.righe_ddt_per_rapportino(bigint) to authenticated;

-- Al salvataggio del rapportino: materiali presi e, se scelto, il resto spostato in magazzino ("in_magazzino" in ogni voce)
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
  select (x->>'riga_ddt_id')::bigint, p_rapporto, sum(coalesce((x->>'quantita')::numeric, 0))
  from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) x
  where exists (select 1 from righe_ddt_acquisto r where r.id = (x->>'riga_ddt_id')::bigint)
  group by (x->>'riga_ddt_id')::bigint
  on conflict (riga_ddt_id, rapporto_id) do update set quantita = prelievi_ddt.quantita + excluded.quantita;
  insert into resti_ddt_magazzino (riga_ddt_id, quantita, rapporto_id)
  select (x->>'riga_ddt_id')::bigint, sum((x->>'in_magazzino')::numeric), p_rapporto
  from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) x
  where coalesce((x->>'in_magazzino')::numeric, 0) > 0
    and exists (select 1 from righe_ddt_acquisto r where r.id = (x->>'riga_ddt_id')::bigint)
  group by (x->>'riga_ddt_id')::bigint
  on conflict (riga_ddt_id) do update set quantita = resti_ddt_magazzino.quantita + excluded.quantita, rapporto_id = excluded.rapporto_id;
  update ddt_acquisto set modificato_il = now()
  where eliminato_il is null and id in (
    select r.ddt_id from righe_ddt_acquisto r
    where r.id in (select (x->>'riga_ddt_id')::bigint from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) x));
end $$;

notify pgrst, 'reload schema';
