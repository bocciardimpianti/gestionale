-- =====================================================================
-- Resto del DDT spostato in magazzino dal rapportino ("📦 in magazzino"):
-- compare anche in "Materiali per tecnico" come spostamento dal tecnico del DDT al Magazzino.
-- Sistema anche i resti già spostati. Servono gli script 0030, 0095 e 0096. Si può rieseguire.
-- =====================================================================

alter table public.movimenti_materiali add column if not exists riga_ddt_id bigint references public.righe_ddt_acquisto(id) on delete cascade;

-- Spostamento dal tecnico del DDT al Magazzino per una riga di DDT (solo la parte non ancora registrata)
create or replace function public.movimento_resto_ddt(p_riga bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  d record;
  gia numeric;
  tot numeric;
begin
  select r.materiale_id, r.descrizione, r.unita_misura, t.data, t.tecnico_id into d
  from righe_ddt_acquisto r join ddt_acquisto t on t.id = r.ddt_id where r.id = p_riga;
  -- DDT senza tecnico: il materiale è già del Magazzino
  if d is null or d.tecnico_id is null then return; end if;
  select coalesce(sum(quantita), 0) into tot from resti_ddt_magazzino where riga_ddt_id = p_riga;
  select coalesce(sum(quantita), 0) into gia from movimenti_materiali where riga_ddt_id = p_riga;
  if tot - gia > 0 then
    insert into movimenti_materiali (data, materiale_id, descrizione, unita_misura, quantita, da_tecnico_id, a_tecnico_id, note, riga_ddt_id)
    values (d.data, d.materiale_id, d.descrizione, d.unita_misura, tot - gia, d.tecnico_id, null, 'Resto del DDT spostato in magazzino dal rapportino', p_riga);
  end if;
end $$;
revoke execute on function public.movimento_resto_ddt(bigint) from public, anon, authenticated;

create or replace function public.registra_prelievi_ddt(p_rapporto bigint, p_righe jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare
  rid bigint;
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
  for rid in select distinct (e->>'riga_ddt_id')::bigint from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) e
             where coalesce((e->>'in_magazzino')::numeric, 0) > 0 loop
    perform public.movimento_resto_ddt(rid);
  end loop;
  update ddt_acquisto set modificato_il = now()
  where eliminato_il is null and id in (
    select r.ddt_id from righe_ddt_acquisto r
    where r.id in (select (e->>'riga_ddt_id')::bigint from jsonb_array_elements(coalesce(p_righe, '[]'::jsonb)) e));
end $$;

-- Resti già spostati prima di questo script
select public.movimento_resto_ddt(riga_ddt_id) from public.resti_ddt_magazzino;

notify pgrst, 'reload schema';
