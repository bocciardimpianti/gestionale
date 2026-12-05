-- =====================================================================
-- SCRIPT UNICO: tutte le modifiche 0070 → 0079 insieme.
-- Si può eseguire anche più volte: quello che c'è già non viene toccato.
-- =====================================================================

-- ---------- 0070_preventivi_senza_ricarico.sql ----------
-- Preventivi: casella "Ricarico sui materiali". Con senza_ricarico = true i materiali sono a prezzo base
-- (il ricarico di ogni riga resta salvato e torna a valere togliendo l'esclusione).
alter table public.preventivi add column if not exists senza_ricarico boolean not null default false;

-- ---------- 0071_tempo_reale.sql ----------
-- Aggiornamento in tempo reale degli elenchi su tutti i dispositivi (telefono, tablet, PC):
-- le tabelle principali entrano nella pubblicazione "supabase_realtime". Le regole di accesso (RLS) restano valide.
do $$
declare t text;
begin
  foreach t in array array['rapporti','ddt_acquisto','preventivi','clienti','materiali','richieste','scadenziario','fgas','impianti','fornitori','tecnici','spese_aziendali'] loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = t)
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------- 0072_velocita_ddt.sql ----------
-- Velocità: elenco DDT (colonna "Nei rapportini") e ricerca dei materiali dentro i documenti.
-- Senza questi indici il caricamento completo dei DDT può superare il tempo massimo ("statement timeout").
-- Si può eseguire anche più volte.
create index if not exists prelievi_ddt_riga_idx on public.prelievi_ddt (riga_ddt_id);

-- Ricerca "Materiali dentro i DDT / rapportini / preventivi" (testo contenuto, anche a metà parola)
create extension if not exists pg_trgm;
create index if not exists righe_ddt_acquisto_descr_trgm on public.righe_ddt_acquisto using gin (descrizione gin_trgm_ops);
create index if not exists righe_rapporto_descr_trgm on public.righe_rapporto using gin (descrizione gin_trgm_ops);
create index if not exists righe_preventivo_descr_trgm on public.righe_preventivo using gin (descrizione gin_trgm_ops);

-- ---------- 0073_progetti_caricare.sql ----------
-- Scheda cliente → "Progetti e schede" / "Preventivi da fornitori": caricare un file a mano.
-- Mancava il permesso di inserire la riga in progetti_file ("new row violates row-level security policy").
drop policy if exists progetti_file_inserire on public.progetti_file;
create policy progetti_file_inserire on public.progetti_file for insert
  with check (public.puo('clienti', 'creare') or public.puo('clienti', 'modificare'));

-- ---------- 0074_confronta_preventivi.sql ----------
-- Menu PAGAMENTI: "Confronta preventivi" (preventivo contro i rapportini che lo citano in "Rif. Preventivo").
-- La vedono gli amministratori; agli altri utenti si può dare il permesso "vedere" da Utenti e permessi.
insert into public.sezioni (chiave, etichetta, gruppo, ordine) values
  ('confronta_preventivi', 'Confronta preventivi', 'PAGAMENTI', 145)
on conflict (chiave) do nothing;

-- ---------- 0075_abbinamenti_confronto.sql ----------
-- Confronta preventivi: materiale del preventivo abbinato a mano a un materiale simile installato nei rapportini.
alter table public.preventivi add column if not exists abbinamenti_confronto jsonb not null default '{}'::jsonb;

-- ---------- 0076_impianti_fotovoltaico.sql ----------
-- =====================================================================
-- Impianti: categoria "Fotovoltaico" con pannelli (codici e numero), potenza, inverter (tipo e modello),
-- ottimizzatori, batterie (modello e numero) e numeri di serie. Catalogati da soli dai rapportini come le altre.
-- Si può eseguire anche più volte.
-- =====================================================================
alter table public.impianti add column if not exists fv_pannelli text;
alter table public.impianti add column if not exists fv_numero_pannelli numeric(8,2);
alter table public.impianti add column if not exists fv_potenza_kwp numeric(10,3);
alter table public.impianti add column if not exists fv_inverter text;
alter table public.impianti add column if not exists fv_ottimizzatori text;
alter table public.impianti add column if not exists fv_batterie text;
alter table public.impianti add column if not exists fv_numero_batterie numeric(8,2);
alter table public.impianti add column if not exists fv_matricole text;

create or replace function public.registra_impianto(p_rapporto bigint, p_categoria text, p_dati jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare r record; v_id bigint;
begin
  if not (public.puo('rapporti', 'creare') or public.puo('rapporti', 'modificare')) then
    raise exception 'Non hai il permesso di modificare i rapportini';
  end if;
  if p_categoria not in ('Clima', 'Caldaie', 'Allarmi', 'Automatismi', 'TVCC', 'Fotovoltaico') then raise exception 'Categoria non valida'; end if;
  select * into r from rapporti where id = p_rapporto and eliminato_il is null;
  if not found or r.cliente_id is null then return null; end if;
  insert into impianti (cliente_id, categoria, rapporto_id, tipo_impianto, impianto, marca, modello, matricola, anno, data_ultimo,
                        defangatore, sdoppiatore, dosatore, pompe_valvole, canna_fumaria_m, canna_fumaria_sezione, impianto_termico,
                        unita_interne, tipo_gas, gas_kg, componenti,
                        fv_pannelli, fv_numero_pannelli, fv_potenza_kwp, fv_inverter, fv_ottimizzatori, fv_batterie, fv_numero_batterie, fv_matricole)
  values (r.cliente_id, p_categoria, r.id, p_dati->>'tipo_impianto', p_dati->>'impianto', p_dati->>'marca', p_dati->>'modello',
          nullif(r.matricola, ''), p_dati->>'anno', r.data,
          p_dati->>'defangatore', p_dati->>'sdoppiatore', p_dati->>'dosatore', p_dati->>'pompe_valvole',
          (p_dati->>'canna_fumaria_m')::numeric, p_dati->>'canna_fumaria_sezione', p_dati->>'impianto_termico',
          p_dati->>'unita_interne', p_dati->>'tipo_gas', (p_dati->>'gas_kg')::numeric, p_dati->>'componenti',
          p_dati->>'fv_pannelli', (p_dati->>'fv_numero_pannelli')::numeric, (p_dati->>'fv_potenza_kwp')::numeric, p_dati->>'fv_inverter',
          p_dati->>'fv_ottimizzatori', p_dati->>'fv_batterie', (p_dati->>'fv_numero_batterie')::numeric, p_dati->>'fv_matricole')
  on conflict (rapporto_id, categoria) do update set
    cliente_id = excluded.cliente_id, marca = excluded.marca, modello = excluded.modello,
    matricola = coalesce(excluded.matricola, impianti.matricola), data_ultimo = excluded.data_ultimo,
    defangatore = excluded.defangatore, sdoppiatore = excluded.sdoppiatore, dosatore = excluded.dosatore,
    pompe_valvole = excluded.pompe_valvole, canna_fumaria_m = excluded.canna_fumaria_m,
    canna_fumaria_sezione = excluded.canna_fumaria_sezione,
    impianto_termico = coalesce(excluded.impianto_termico, impianti.impianto_termico),
    unita_interne = excluded.unita_interne, tipo_gas = coalesce(excluded.tipo_gas, impianti.tipo_gas),
    gas_kg = coalesce(excluded.gas_kg, impianti.gas_kg), componenti = excluded.componenti,
    fv_pannelli = excluded.fv_pannelli, fv_numero_pannelli = excluded.fv_numero_pannelli, fv_potenza_kwp = excluded.fv_potenza_kwp,
    fv_inverter = excluded.fv_inverter, fv_ottimizzatori = excluded.fv_ottimizzatori, fv_batterie = excluded.fv_batterie,
    fv_numero_batterie = excluded.fv_numero_batterie,
    -- numeri di serie scritti a mano: restano, se dai materiali non ne arrivano
    fv_matricole = coalesce(excluded.fv_matricole, impianti.fv_matricole)
  returning id into v_id;
  if jsonb_typeof(p_dati->'materiali') = 'array' then
    delete from materiali_impianto where impianto_id = v_id and rapporto_id = p_rapporto;
    insert into materiali_impianto (impianto_id, rapporto_id, materiale_id, descrizione, quantita, unita_misura, ordine)
    select v_id, p_rapporto, (select id from materiali where id = nullif(m->>'materiale_id', '')::bigint),
           m->>'descrizione', nullif(m->>'quantita', '')::numeric, m->>'unita_misura', o::int
    from jsonb_array_elements(p_dati->'materiali') with ordinality as t(m, o)
    where coalesce(m->>'descrizione', '') <> '';
  end if;
  update rapporti set impianto_id = v_id where id = p_rapporto and impianto_id is null;
  return v_id;
end $$;
grant execute on function public.registra_impianto(bigint, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ---------- 0077_rapporti_confronto.sql ----------
-- Confronta preventivi: rapportini aggiunti a mano al confronto (vecchi interventi senza "Rif. Preventivo" collegato).
alter table public.preventivi add column if not exists rapporti_confronto jsonb not null default '[]'::jsonb;

-- ---------- 0078_preventivi_visti.sql ----------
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

-- ---------- 0079_voci_solo_preventivo.sql ----------
-- Preventivi: voci descrittive scritte a mano che valgono solo per quel preventivo (non vanno in magazzino).
alter table public.righe_preventivo add column if not exists solo_preventivo boolean not null default false;
