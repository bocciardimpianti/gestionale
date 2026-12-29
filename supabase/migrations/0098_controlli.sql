-- =====================================================================
-- Menu "Controlli": controlli incrociati su magazzino, DDT, rapportini e pagamenti.
-- La vedono gli amministratori e chi ha il permesso "vedere" della sezione Controlli
-- (qui si dà a Marica Gronchi). Servono gli script 0095-0097. Si può rieseguire.
-- =====================================================================

insert into public.sezioni (chiave, etichetta, gruppo, ordine) values ('controlli', 'Controlli', 'ANALISI E CONTROLLI', 620)
on conflict (chiave) do nothing;

insert into public.permessi (utente_id, sezione, vedere)
select id, 'controlli', true from public.profili where nome ilike '%marica%' and nome ilike '%gronchi%'
on conflict (utente_id, sezione) do update set vedere = true;

create or replace function public.controlli_gestionale()
returns table (codice text, gravita text, titolo text, dettaglio text, sezione text, record_id bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.puo('controlli', 'vedere') then raise exception 'Non hai il permesso di vedere i controlli'; end if;

  -- 1. Resto del DDT spostato in magazzino sia dal rapportino sia a mano da "Materiali per tecnico"
  return query
  select 'doppi_spostamenti', 'errore', m1.descrizione,
         format('%s spostati in magazzino dal rapportino (DDT del %s) e altri %s spostati a mano il %s da %s: forse contati due volte',
                trim_scale(m1.quantita), to_char(m1.data, 'DD/MM/YYYY'), trim_scale(m2.quantita), to_char(m2.data, 'DD/MM/YYYY'), coalesce(t.nome, 'tecnico')),
         'ddt_acquisto', r.ddt_id
  from movimenti_materiali m1
  join righe_ddt_acquisto r on r.id = m1.riga_ddt_id
  join movimenti_materiali m2 on m2.riga_ddt_id is null and m2.a_tecnico_id is null and m2.da_tecnico_id = m1.da_tecnico_id
       and m2.materiale_id = m1.materiale_id and m2.data between m1.data and m1.data + 45
  left join tecnici t on t.id = m1.da_tecnico_id
  where m1.riga_ddt_id is not null
  limit 100;

  -- 2. Rapportini con più materiale di quanto arrivato col DDT
  return query
  select 'oltre_ddt', 'errore', d.descrizione,
         format('Arrivati %s %s col DDT %s del %s, usati o spostati %s', trim_scale(d.quantita), coalesce(d.unita_misura, ''), coalesce(t.numero_ddt, '?'), to_char(t.data, 'DD/MM/YYYY'),
                trim_scale(pr.quantita)),
         'ddt_acquisto', t.id
  from (select * from righe_ddt_acquisto where id in (select riga_ddt_id from righe_rapporto where riga_ddt_id is not null)) d
  join ddt_acquisto t on t.id = d.ddt_id and t.eliminato_il is null
  cross join lateral public.prese_riga_ddt(d.id) pr
  where not d.servizio and pr.quantita > coalesce(d.quantita, 0) + 0.001
  limit 100;

  -- 3. Giacenze negative
  return query
  select 'giacenza_negativa', 'attenzione', m.descrizione,
         format('Giacenza %s %s: installato più di quanto risulta comprato (DDT mancante o materiale sbagliato nel rapportino)', trim_scale(m.giacenza), coalesce(m.unita_misura, '')),
         'materiali', m.id
  from materiali m
  where m.eliminato_il is null and m.giacenza < 0
  order by m.giacenza
  limit 100;

  -- 4. DDT caricati due volte (stesso fornitore e numero)
  return query
  select 'ddt_doppi', 'errore', coalesce(f.nome, 'Fornitore?') || ' – DDT n. ' || min(d.numero_ddt),
         format('Caricato %s volte: %s', count(*), string_agg(to_char(d.data, 'DD/MM/YYYY') || coalesce(' (' || trim_scale(d.totale) || ' €)', ''), ', ' order by d.id)),
         'ddt_acquisto', min(d.id)
  from ddt_acquisto d left join fornitori f on f.id = d.fornitore_id
  where d.eliminato_il is null and coalesce(trim(d.numero_ddt), '') <> ''
  group by d.fornitore_id, f.nome, ltrim(lower(regexp_replace(d.numero_ddt, '[^0-9a-zA-Z]', '', 'g')), '0')
  having count(*) > 1
  limit 100;

  -- 5. DDT con il totale diverso dalla somma delle righe, o letti dal PDF con avvisi
  return query
  select 'ddt_totale', 'attenzione', coalesce(f.nome, 'Fornitore?') || ' – DDT n. ' || coalesce(d.numero_ddt, '?'),
         format('Totale %s € ma le righe fanno %s €', trim_scale(d.totale), trim_scale(s.tot)), 'ddt_acquisto', d.id
  from ddt_acquisto d left join fornitori f on f.id = d.fornitore_id
  cross join lateral (select round(coalesce(sum(r.totale_ivato), 0), 2) as tot, count(*) as n from righe_ddt_acquisto r where r.ddt_id = d.id) s
  where d.eliminato_il is null and d.gguid_reportone is null and s.n > 0 and abs(coalesce(d.totale, 0) - s.tot) > 0.05
  limit 100;
  return query
  select 'ddt_avvisi_pdf', 'attenzione', coalesce(f.nome, 'Fornitore?') || ' – DDT n. ' || coalesce(d.numero_ddt, '?'),
         'Lettura del PDF da controllare: ' || substring(d.note from 'Da controllare \(lettura PDF\): ([^\n]*)'), 'ddt_acquisto', d.id
  from ddt_acquisto d left join fornitori f on f.id = d.fornitore_id
  where d.eliminato_il is null and d.note like '%Da controllare (lettura PDF)%' and d.data >= current_date - 120
  order by d.data desc limit 100;

  -- 6. Righe di DDT senza materiale di magazzino (ultimi 6 mesi)
  return query
  select 'ddt_senza_materiale', 'info', coalesce(r.descrizione, '(senza descrizione)'),
         format('DDT %s n. %s del %s: riga non collegata al magazzino', coalesce(f.nome, ''), coalesce(d.numero_ddt, '?'), to_char(d.data, 'DD/MM/YYYY')), 'ddt_acquisto', d.id
  from righe_ddt_acquisto r join ddt_acquisto d on d.id = r.ddt_id and d.eliminato_il is null
  left join fornitori f on f.id = d.fornitore_id
  where r.materiale_id is null and not r.servizio and d.data >= current_date - 180 and d.gguid_reportone is null
  order by d.data desc limit 100;

  -- 7. Materiale di un DDT preso da un tecnico, fermo da più di 30 giorni (non installato né spostato)
  return query
  with x as (
    select r.id, r.descrizione, r.unita_misura, r.quantita, d.id as ddt_id, d.data, d.numero_ddt, d.tecnico_id,
           (select coalesce(sum(rr.quantita), 0) from righe_rapporto rr join rapporti p on p.id = rr.rapporto_id and p.eliminato_il is null
             where rr.materiale_id = r.materiale_id and p.tecnico_id = d.tecnico_id and p.data >= d.data - 14) as usato,
           (select coalesce(sum(m.quantita), 0) from movimenti_materiali m
             where m.materiale_id = r.materiale_id and m.da_tecnico_id = d.tecnico_id and m.data >= d.data) as spostato
    from righe_ddt_acquisto r join ddt_acquisto d on d.id = r.ddt_id and d.eliminato_il is null
    where d.tecnico_id is not null and r.materiale_id is not null and not r.servizio
      and d.data between current_date - 120 and current_date - 30
  )
  select 'fermo_dal_tecnico', 'info', x.descrizione,
         format('%s: %s %s del DDT n. %s del %s non risultano installati né spostati', coalesce(t.nome, 'tecnico'),
                trim_scale(x.quantita - x.usato - x.spostato), coalesce(x.unita_misura, ''), coalesce(x.numero_ddt, '?'), to_char(x.data, 'DD/MM/YYYY')),
         'ddt_acquisto', x.ddt_id
  from x left join tecnici t on t.id = x.tecnico_id
  where x.quantita - x.usato - x.spostato > 0.001
  order by x.data limit 100;

  -- 8. Rapportini senza cliente, tecnico o ore (ultimi 12 mesi)
  return query
  select 'rapportino_incompleto', 'attenzione', format('Rapportino n. %s del %s', coalesce(p.numero::text, '?'), to_char(p.data, 'DD/MM/YYYY')),
         'Manca: ' || concat_ws(', ', case when p.cliente_id is null then 'cliente' end, case when p.tecnico_id is null then 'tecnico' end,
                                   case when coalesce(p.totale_ore, 0) = 0 and p.ora_inizio is null and coalesce(p.tariffa_fissa, 0) = 0 then 'ore' end),
         'rapporti', p.id
  from rapporti p
  where p.eliminato_il is null and p.data >= current_date - 365
    and (p.cliente_id is null or p.tecnico_id is null or (coalesce(p.totale_ore, 0) = 0 and p.ora_inizio is null and coalesce(p.tariffa_fissa, 0) = 0))
  order by p.data desc limit 100;

  -- 9. Ore lavorate ma imponibile 0 (senza "azzera imponibile")
  return query
  select 'ore_senza_imponibile', 'errore', format('Rapportino n. %s del %s', coalesce(p.numero::text, '?'), to_char(p.data, 'DD/MM/YYYY')),
         format('%s ore di lavoro ma imponibile 0 €%s', trim_scale(p.totale_ore), coalesce(' – ' || c.nome, '')), 'rapporti', p.id
  from rapporti p left join clienti c on c.id = p.cliente_id
  where p.eliminato_il is null and p.data >= current_date - 365 and coalesce(p.totale_ore, 0) > 0
    and coalesce(p.imponibile, 0) = 0 and not p.azzera_imponibile and not p.considera_totale_preventivo
  order by p.data desc limit 100;

  -- 10. Stesso tecnico con orari sovrapposti nello stesso giorno (ultimi 6 mesi)
  return query
  select 'orari_sovrapposti', 'attenzione', format('%s – %s', coalesce(t.nome, 'tecnico'), to_char(a.data, 'DD/MM/YYYY')),
         format('Rapportino n. %s (%s-%s) e n. %s (%s-%s) si sovrappongono', a.numero, to_char(a.ora_inizio, 'HH24:MI'), to_char(a.ora_fine, 'HH24:MI'),
                b.numero, to_char(b.ora_inizio, 'HH24:MI'), to_char(b.ora_fine, 'HH24:MI')), 'rapporti', a.id
  from rapporti a
  join rapporti b on b.tecnico_id = a.tecnico_id and b.data = a.data and b.id > a.id and b.eliminato_il is null
       and b.ora_inizio is not null and b.ora_fine is not null and b.ora_inizio < a.ora_fine and a.ora_inizio < b.ora_fine
  left join tecnici t on t.id = a.tecnico_id
  where a.eliminato_il is null and a.tecnico_id is not null and a.ora_inizio is not null and a.ora_fine is not null
    and a.ora_fine > a.ora_inizio and b.ora_fine > b.ora_inizio and a.data >= current_date - 180
  order by a.data desc limit 100;

  -- 11. Materiali a prezzo 0 nei rapportini (ultimi 6 mesi)
  return query
  select 'materiale_prezzo_zero', 'attenzione', coalesce(rr.descrizione, '(senza descrizione)'),
         format('Prezzo 0 nel rapportino n. %s del %s%s', coalesce(p.numero::text, '?'), to_char(p.data, 'DD/MM/YYYY'), coalesce(' – ' || c.nome, '')), 'rapporti', p.id
  from righe_rapporto rr join rapporti p on p.id = rr.rapporto_id and p.eliminato_il is null
  left join clienti c on c.id = p.cliente_id
  where coalesce(rr.quantita, 0) > 0 and coalesce(rr.prezzo_finale, rr.prezzo, 0) = 0 and coalesce(rr.totale, 0) = 0
    and not rr.importata and not p.azzera_imponibile and p.data >= current_date - 180
  order by p.data desc limit 100;

  -- 12. Pagata senza data di pagamento, o data senza "pagata"
  return query
  select 'pagata_data', 'attenzione', format('Rapportino n. %s del %s', coalesce(p.numero::text, '?'), to_char(p.data, 'DD/MM/YYYY')),
         case when p.pagata then 'Segnato pagato ma senza data di pagamento' else 'Ha la data di pagamento ma non è segnato pagato' end, 'rapporti', p.id
  from rapporti p
  where p.eliminato_il is null and p.data >= current_date - 365 and (p.pagata and p.data_pagamento is null or not p.pagata and p.data_pagamento is not null)
  order by p.data desc limit 100;

  -- 13. Numeri di rapportino doppi, e numeri saltati tra gli ultimi 300
  return query
  select 'numeri_doppi', 'errore', format('Rapportino n. %s', p.numero), format('Usato %s volte', count(*)), 'rapporti', min(p.id)
  from rapporti p where p.eliminato_il is null and p.numero is not null
  group by p.numero having count(*) > 1 limit 100;
  return query
  with mx as (select max(numero) as m from rapporti where eliminato_il is null)
  select 'numeri_saltati', 'info', format('Rapportino n. %s', g), 'Numero saltato: nessun rapportino (nemmeno nel cestino) ha questo numero', 'rapporti', null::bigint
  from mx, generate_series(greatest(mx.m - 300, 1), mx.m) g
  where not exists (select 1 from rapporti where numero = g)
  limit 100;

  -- 14. DDT con pagamento a rate senza scadenze, o rate che non arrivano al totale
  return query
  select 'ddt_rate', 'attenzione', coalesce(f.nome, 'Fornitore?') || ' – DDT n. ' || coalesce(d.numero_ddt, '?'),
         case when s.n = 0 then format('Pagamento "%s" ma nessuna scadenza nello scadenziario', d.tipologia_pagamento)
              else format('Le rate fanno %s € ma il DDT è di %s €', trim_scale(s.tot), trim_scale(d.totale)) end,
         'ddt_acquisto', d.id
  from ddt_acquisto d left join fornitori f on f.id = d.fornitore_id
  cross join lateral (select count(*) as n, round(coalesce(sum(importo), 0), 2) as tot from scadenziario x where x.ddt_id = d.id and x.eliminato_il is null) s
  where d.eliminato_il is null and d.gguid_reportone is null and coalesce(d.totale, 0) > 0 and d.data >= current_date - 365
    and coalesce(d.tipologia_pagamento, '') ~ '\d' and not d.pagato
    and (s.n = 0 or abs(s.tot - d.totale) > 0.05)
  order by d.data desc limit 100;

  -- 15. Scadenze passate non pagate
  return query
  select 'scadenze_passate', case when x.data < current_date - 30 then 'errore' else 'attenzione' end,
         coalesce(x.nominativo, 'Scadenza'),
         format('%s € scaduti il %s%s', trim_scale(x.importo), to_char(x.data, 'DD/MM/YYYY'), coalesce(' – ' || x.descrizione, '')), 'scadenziario', x.id
  from scadenziario x
  where x.eliminato_il is null and not x.pagato and x.data < current_date and x.data >= current_date - 365
  order by x.data limit 100;

  -- 16. Preventivi accettati senza rapportini collegati
  return query
  select 'preventivo_senza_rapportino', 'attenzione', format('Preventivo %s del %s', coalesce(v.numero, '?'), to_char(v.data, 'DD/MM/YYYY')),
         format('Accettato%s (%s €) ma nessun rapportino lo cita: lavoro fatto e non fatturato?', coalesce(' – ' || c.nome, ''), trim_scale(v.totale)), 'preventivi', v.id
  from preventivi v left join clienti c on c.id = v.cliente_id
  where v.eliminato_il is null and v.stato in ('Accettato', 'Approvato', 'Eseguito') and v.data >= current_date - 365
    and coalesce(jsonb_array_length(v.rapporti_confronto), 0) = 0
    and not exists (select 1 from rapporti p where p.eliminato_il is null and coalesce(trim(v.numero), '') <> ''
                    and p.rif_preventivo ilike '%' || trim(v.numero) || '%')
  order by v.data desc limit 100;
end $$;
grant execute on function public.controlli_gestionale() to authenticated;

notify pgrst, 'reload schema';
