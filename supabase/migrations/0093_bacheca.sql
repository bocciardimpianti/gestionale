-- =====================================================================
-- Bacheca compiti: chat di gruppo dove ogni messaggio è una cosa da fare
-- - chi scrive sceglie per chi è (una o più persone, oppure tutti), la priorità e la scadenza
-- - si può collegare a un cliente, un preventivo, un rapportino, un fornitore; può essere una mail o un ordine da mandare
-- - si vede chi l'ha letto e chi l'ha fatto (con la storia di ogni cambiamento)
-- - promemoria sul telefono finché non è fatto (ogni 15 minuti si controlla cosa ricordare)
-- Si può eseguire anche più volte.
-- =====================================================================

insert into public.sezioni (chiave, etichetta, gruppo, ordine)
values ('bacheca', 'Bacheca compiti', 'ATTIVITA', 5)
on conflict (chiave) do nothing;

-- Tutti gli utenti già presenti possono usarla (vedere, scrivere, segnare fatto); si cambia in "Utenti e permessi"
insert into public.permessi (utente_id, sezione, vedere, creare, modificare)
select p.id, 'bacheca', true, true, true from public.profili p where p.ruolo <> 'admin'
on conflict (utente_id, sezione) do nothing;

create table if not exists public.compiti (
  id                bigint generated always as identity primary key,
  testo             text not null,
  tipo              text not null default 'da_fare' check (tipo in ('da_fare','chiamata','mail','ordine','preventivo','intervento','nota')),
  priorita          text not null default 'normale' check (priorita in ('bassa','normale','alta','urgente')),
  scadenza          timestamptz,
  assegnati         uuid[] not null default '{}',          -- vuoto = per tutti
  cliente_id        bigint references public.clienti(id) on delete set null,
  preventivo_id     bigint references public.preventivi(id) on delete set null,
  rapporto_id       bigint references public.rapporti(id) on delete set null,
  fornitore_id      bigint references public.fornitori(id) on delete set null,
  mail_a            text,
  mail_oggetto      text,
  mail_testo        text,
  stato             text not null default 'aperto' check (stato in ('aperto','fatto','annullato')),
  esito             text,
  fatto_da          uuid references public.profili(id) on delete set null,
  fatto_il          timestamptz,
  creato_da         uuid not null default auth.uid() references public.profili(id) on delete cascade,
  creato_il         timestamptz not null default now(),
  modificato_il     timestamptz not null default now(),
  ultimo_promemoria timestamptz not null default now(),
  promemoria_inviati int not null default 0,
  eliminato_il      timestamptz
);
create index if not exists compiti_aperti on public.compiti (stato, eliminato_il);

-- Risposte e storia (i messaggi "sistema" sono scritti dal database: fatto, riaperto, priorità cambiata…)
create table if not exists public.compiti_messaggi (
  id          bigint generated always as identity primary key,
  compito_id  bigint not null references public.compiti(id) on delete cascade,
  utente      uuid default auth.uid() references public.profili(id) on delete set null,
  testo       text not null,
  sistema     boolean not null default false,
  creato_il   timestamptz not null default now()
);
create index if not exists compiti_messaggi_compito on public.compiti_messaggi (compito_id);

-- Chi l'ha visto e quando
create table if not exists public.compiti_visti (
  compito_id  bigint not null references public.compiti(id) on delete cascade,
  utente      uuid not null default auth.uid() references public.profili(id) on delete cascade,
  visto_il    timestamptz not null default now(),
  primary key (compito_id, utente)
);

alter table public.compiti enable row level security;
alter table public.compiti_messaggi enable row level security;
alter table public.compiti_visti enable row level security;

drop policy if exists compiti_lettura on public.compiti;
create policy compiti_lettura on public.compiti for select using (public.puo('bacheca', 'vedere'));
drop policy if exists compiti_nuovi on public.compiti;
create policy compiti_nuovi on public.compiti for insert with check (public.puo('bacheca', 'creare') and creato_da = auth.uid());
drop policy if exists compiti_modifica on public.compiti;
create policy compiti_modifica on public.compiti for update using (public.puo('bacheca', 'vedere')) with check (public.puo('bacheca', 'vedere'));

drop policy if exists compiti_messaggi_lettura on public.compiti_messaggi;
create policy compiti_messaggi_lettura on public.compiti_messaggi for select using (public.puo('bacheca', 'vedere'));
drop policy if exists compiti_messaggi_nuovi on public.compiti_messaggi;
create policy compiti_messaggi_nuovi on public.compiti_messaggi for insert with check (public.puo('bacheca', 'vedere') and utente = auth.uid() and not sistema);

drop policy if exists compiti_visti_lettura on public.compiti_visti;
create policy compiti_visti_lettura on public.compiti_visti for select using (public.puo('bacheca', 'vedere'));
drop policy if exists compiti_visti_miei on public.compiti_visti;
create policy compiti_visti_miei on public.compiti_visti for insert with check (utente = auth.uid() and public.puo('bacheca', 'vedere'));
drop policy if exists compiti_visti_aggiorna on public.compiti_visti;
create policy compiti_visti_aggiorna on public.compiti_visti for update using (utente = auth.uid()) with check (utente = auth.uid());

grant select, insert, update on public.compiti, public.compiti_messaggi, public.compiti_visti to authenticated;
grant all on public.compiti, public.compiti_messaggi, public.compiti_visti to service_role;

-- Nomi di chi lavora nella bacheca (per scegliere a chi assegnare)
create or replace function public.utenti_bacheca() returns table (id uuid, nome text)
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(nullif(p.nome, ''), split_part(p.email, '@', 1))
  from profili p
  where p.attivo and public.puo('bacheca', 'vedere')
    and (p.ruolo = 'admin' or exists (select 1 from permessi pe where pe.utente_id = p.id and pe.sezione = 'bacheca' and pe.vedere))
  order by 2
$$;
grant execute on function public.utenti_bacheca() to authenticated;

-- Storia automatica: chi l'ha fatto, riaperto, cambiato priorità, scadenza o persone
create or replace function public.compiti_storia() returns trigger
language plpgsql security definer set search_path = public as $$
declare chi text;
begin
  new.modificato_il := now();
  select coalesce(nullif(nome, ''), split_part(email, '@', 1)) into chi from profili where id = auth.uid();
  chi := coalesce(chi, 'Qualcuno');
  if new.stato is distinct from old.stato then
    if new.stato = 'fatto' then
      new.fatto_da := coalesce(auth.uid(), new.fatto_da); new.fatto_il := now();
      insert into compiti_messaggi (compito_id, utente, testo, sistema) values (new.id, auth.uid(), '✅ ' || chi || ' l''ha segnato FATTO' || coalesce(': ' || nullif(new.esito, ''), ''), true);
    elsif new.stato = 'annullato' then
      insert into compiti_messaggi (compito_id, utente, testo, sistema) values (new.id, auth.uid(), '🚫 ' || chi || ' l''ha annullato', true);
    else
      new.fatto_da := null; new.fatto_il := null; new.ultimo_promemoria := now();
      insert into compiti_messaggi (compito_id, utente, testo, sistema) values (new.id, auth.uid(), '↩️ ' || chi || ' l''ha riaperto', true);
    end if;
  end if;
  if new.priorita is distinct from old.priorita then
    insert into compiti_messaggi (compito_id, utente, testo, sistema) values (new.id, auth.uid(), '⚑ ' || chi || ': priorità ' || new.priorita, true);
  end if;
  if new.scadenza is distinct from old.scadenza then
    new.ultimo_promemoria := now();
    insert into compiti_messaggi (compito_id, utente, testo, sistema) values (new.id, auth.uid(), '⏰ ' || chi || ': scadenza ' ||
      coalesce(to_char(new.scadenza at time zone 'Europe/Rome', 'DD/MM/YYYY HH24:MI'), 'tolta'), true);
  end if;
  if new.assegnati is distinct from old.assegnati then
    insert into compiti_messaggi (compito_id, utente, testo, sistema) values (new.id, auth.uid(), '👥 ' || chi || ': ora è per ' ||
      coalesce((select string_agg(coalesce(nullif(p.nome, ''), split_part(p.email, '@', 1)), ', ') from profili p where p.id = any(new.assegnati)), 'tutti'), true);
  end if;
  if new.eliminato_il is not null and old.eliminato_il is null then
    insert into compiti_messaggi (compito_id, utente, testo, sistema) values (new.id, auth.uid(), '🗑️ ' || chi || ' l''ha eliminato', true);
  end if;
  return new;
end $$;
drop trigger if exists compiti_storia on public.compiti;
create trigger compiti_storia before update on public.compiti for each row execute function public.compiti_storia();

-- Quanti compiti ho: da vedere (per me, non ancora letti), scaduti, aperti
create or replace function public.compiti_miei() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'da_vedere', count(*) filter (where not exists (select 1 from compiti_visti v where v.compito_id = c.id and v.utente = auth.uid())),
    'scaduti', count(*) filter (where c.scadenza < now()),
    'urgenti', count(*) filter (where c.priorita = 'urgente'),
    'aperti', count(*))
  from compiti c
  where public.puo('bacheca', 'vedere') and c.stato = 'aperto' and c.eliminato_il is null
    and (auth.uid() = any(c.assegnati) or (cardinality(c.assegnati) = 0 and c.creato_da <> auth.uid()))
$$;
grant execute on function public.compiti_miei() to authenticated;

-- Promemoria da mandare adesso (lo chiama la funzione "notifiche" ogni 15 minuti): ogni quante ore dipende dalla priorità
--   urgente 1 h · alta 4 h · normale 24 h · bassa 72 h. Dalle 7 alle 20 (urgenti fino alle 22), domenica solo gli urgenti.
create or replace function public.compiti_promemoria()
returns table (id bigint, destinatari uuid[], titolo text, testo text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  r record; ore int; dest uuid[]; non_visti uuid[]; ora int; dow int; t text;
  ultimo timestamptz;
begin
  ora := extract(hour from now() at time zone 'Europe/Rome');
  dow := extract(dow from now() at time zone 'Europe/Rome');
  for r in select * from compiti c where c.stato = 'aperto' and c.eliminato_il is null loop
    if r.priorita = 'urgente' then
      continue when ora < 7 or ora >= 22;
    else
      continue when ora < 7 or ora >= 20 or dow = 0;
    end if;
    ore := case r.priorita when 'urgente' then 1 when 'alta' then 4 when 'normale' then 24 else 72 end;
    ultimo := r.ultimo_promemoria;
    -- Appena passata la scadenza si avvisa subito, poi ogni "ore"
    continue when ultimo > now() - make_interval(hours => ore)
      and not (r.scadenza is not null and r.scadenza <= now() and ultimo < r.scadenza);

    dest := case when cardinality(r.assegnati) > 0 then r.assegnati
      else (select array_agg(u.id) from profili u where u.attivo and u.id <> r.creato_da
              and (u.ruolo = 'admin' or exists (select 1 from permessi pe where pe.utente_id = u.id and pe.sezione = 'bacheca' and pe.vedere))) end;
    non_visti := (select array_agg(d) from unnest(dest) d where not exists (select 1 from compiti_visti v where v.compito_id = r.id and v.utente = d));
    t := left(r.testo, 140);

    if r.tipo = 'nota' then
      continue when non_visti is null;
      id := r.id; destinatari := non_visti; titolo := 'Messaggio non ancora letto'; testo := t;
    elsif r.scadenza is not null and r.scadenza <= now() then
      -- Scaduto: lo sanno le persone e chi l'ha scritto (così può controllare)
      id := r.id; destinatari := array(select distinct x from unnest(coalesce(dest, '{}') || r.creato_da) x);
      titolo := '⏰ SCADUTO: non ancora fatto'; testo := t;
    elsif r.scadenza is not null and r.scadenza <= now() + make_interval(hours => greatest(ore, 2)) then
      id := r.id; destinatari := dest; titolo := '⏰ In scadenza ' || to_char(r.scadenza at time zone 'Europe/Rome', 'DD/MM HH24:MI'); testo := t;
    elsif non_visti is not null then
      id := r.id; destinatari := non_visti; titolo := case when r.priorita = 'urgente' then 'URGENTE – non ancora letto' else 'Da leggere nella bacheca' end; testo := t;
    elsif r.priorita in ('urgente', 'alta') or r.creato_il < now() - interval '3 days' then
      id := r.id; destinatari := dest; titolo := case when r.priorita = 'urgente' then 'URGENTE – ancora da fare' else 'Ancora da fare' end; testo := t;
    else
      continue;
    end if;
    continue when destinatari is null or cardinality(destinatari) = 0;
    update compiti set ultimo_promemoria = now(), promemoria_inviati = promemoria_inviati + 1 where compiti.id = r.id;
    return next;
  end loop;
end $$;
revoke execute on function public.compiti_promemoria() from public, anon, authenticated;
grant execute on function public.compiti_promemoria() to service_role;

-- Aggiornamento in tempo reale su tutti i dispositivi
do $$
declare t text;
begin
  foreach t in array array['compiti','compiti_messaggi','compiti_visti'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Promemoria ogni 15 minuti, anche a gestionale chiuso (la funzione "notifiche" manda gli avvisi sul telefono)
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'compiti-promemoria';
select cron.schedule('compiti-promemoria', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://rvnjbpfhvhtfjowjlvxy.supabase.co/functions/v1/notifiche',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{"azione": "promemoria"}'::jsonb)
$$);

notify pgrst, 'reload schema';
