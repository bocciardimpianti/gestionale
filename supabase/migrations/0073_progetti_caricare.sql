-- Scheda cliente → "Progetti e schede" / "Preventivi da fornitori": caricare un file a mano.
-- Mancava il permesso di inserire la riga in progetti_file ("new row violates row-level security policy").
drop policy if exists progetti_file_inserire on public.progetti_file;
create policy progetti_file_inserire on public.progetti_file for insert
  with check (public.puo('clienti', 'creare') or public.puo('clienti', 'modificare'));
