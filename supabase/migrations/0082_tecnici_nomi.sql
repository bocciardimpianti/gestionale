-- 0082: i nomi dei tecnici si leggono anche senza il permesso sull'anagrafica "Tecnici"
-- (chi fa rapportini, DDT o richieste deve vedere il nome del tecnico, altrimenti il campo resta vuoto e si perde)
drop policy if exists tecnici_vedere_nomi on public.tecnici;
create policy tecnici_vedere_nomi on public.tecnici for select
  using (public.puo('rapporti', 'vedere') or public.puo('ddt_acquisto', 'vedere') or public.puo('richieste', 'vedere'));
