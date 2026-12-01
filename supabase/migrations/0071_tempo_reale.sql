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
