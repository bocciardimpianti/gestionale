-- 0080: il tecnico che entra con il suo utente viene messo da solo nei rapportini e nei DDT che crea
-- (così il registro "Materiali per tecnico" sa di chi sono). Se l'utente non è ancora collegato a un tecnico,
-- si collega da solo al tecnico con lo stesso nome (anche nome e cognome invertiti, o dall'e-mail nome.cognome@…).

-- Parole di un nome in ordine alfabetico ("Gronchi Michael" = "michael gronchi")
create or replace function public.parole_nome(t text) returns text
language sql immutable as $$
  select coalesce(string_agg(w, ' ' order by w), '')
  from regexp_split_to_table(lower(coalesce(t, '')), '[^a-zà-ú]+') w
  where length(w) >= 2
$$;

-- Tecnico dell'utente collegato (lo legge anche chi non ha il permesso di vedere l'anagrafica dei tecnici)
create or replace function public.mio_tecnico() returns table (id bigint, nome text)
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_nome text;
  v_quanti int;
  p record;
begin
  if auth.uid() is null then return; end if;
  select t.id, t.nome into v_id, v_nome from tecnici t
   where t.utente_id = auth.uid() and t.eliminato_il is null order by t.id limit 1;
  if v_id is null then
    select pr.nome, pr.email into p from profili pr where pr.id = auth.uid() and pr.attivo;
    if p is null then return; end if;
    -- Solo se c'è un unico tecnico con quel nome e non è ancora collegato a nessuno
    select count(*), min(t.id) into v_quanti, v_id from tecnici t
     where t.eliminato_il is null and t.utente_id is null and t.nome !~* 'amministrazione'
       and public.parole_nome(t.nome) <> ''
       and (public.parole_nome(t.nome) = public.parole_nome(p.nome)
            or public.parole_nome(t.nome) = public.parole_nome(split_part(p.email, '@', 1)));
    if v_quanti <> 1 then return; end if;
    update tecnici set utente_id = auth.uid() where tecnici.id = v_id;
    select t.nome into v_nome from tecnici t where t.id = v_id;
  end if;
  id := v_id; nome := v_nome;
  return next;
end $$;
grant execute on function public.mio_tecnico() to authenticated;

-- Chi ha creato rapportini e DDT
alter table public.rapporti add column if not exists creato_da uuid default auth.uid();
alter table public.ddt_acquisto add column if not exists creato_da uuid default auth.uid();

-- Rapportino o DDT creato da un tecnico (non dagli amministratori) senza tecnico: si mette il suo
create or replace function public.tecnico_da_utente() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tecnico_id is null and auth.uid() is not null and not public.is_admin() then
    select m.id into new.tecnico_id from public.mio_tecnico() m;
  end if;
  return new;
end $$;

drop trigger if exists rapporti_tecnico_utente on public.rapporti;
create trigger rapporti_tecnico_utente before insert on public.rapporti
  for each row execute function public.tecnico_da_utente();
drop trigger if exists ddt_tecnico_utente on public.ddt_acquisto;
create trigger ddt_tecnico_utente before insert on public.ddt_acquisto
  for each row execute function public.tecnico_da_utente();

-- Rapportini e DDT già fatti senza tecnico: quello dell'utente che li ha creati (dal registro attività),
-- solo se quell'utente è collegato a un tecnico e non è un amministratore
update public.rapporti r set tecnico_id = t.id
  from public.registro g
  join public.tecnici t on t.utente_id = g.utente_id and t.eliminato_il is null
  join public.profili pr on pr.id = g.utente_id and pr.ruolo <> 'admin'
 where r.tecnico_id is null and g.azione = 'rapporti_creato' and (g.dettagli->>'id')::bigint = r.id;
update public.ddt_acquisto d set tecnico_id = t.id
  from public.registro g
  join public.tecnici t on t.utente_id = g.utente_id and t.eliminato_il is null
  join public.profili pr on pr.id = g.utente_id and pr.ruolo <> 'admin'
 where d.tecnico_id is null and g.azione in ('ddt_acquisto_creato', 'ddt_acquisto_da_pdf') and (g.dettagli->>'id')::bigint = d.id;
