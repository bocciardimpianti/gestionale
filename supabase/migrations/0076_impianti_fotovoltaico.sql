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
