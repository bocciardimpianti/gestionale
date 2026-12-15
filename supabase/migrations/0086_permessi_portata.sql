-- =====================================================================
-- 0086: permessi più personalizzabili.
-- 1) "Quali vede" per Rapportini, DDT di acquisto e Richieste di intervento:
--      tutti            = tutti i documenti (come prima)
--      propri           = solo i suoi (tecnico del documento o creato da lui; per le richieste anche quelle da assegnare)
--      propri_clienti   = (solo rapportini) i suoi + tutti i rapportini dei clienti per cui ha lavorato (storico del cliente)
-- 2) profili.guadagno: vede "totale preventivo" e "guadagno" nei rapportini (vuoto = come prima, in base alla mansione)
-- Si può eseguire anche più volte.
-- =====================================================================
alter table public.permessi add column if not exists portata text not null default 'tutti';
alter table public.permessi drop constraint if exists permessi_portata_check;
alter table public.permessi add constraint permessi_portata_check check (portata in ('tutti', 'propri', 'propri_clienti'));
alter table public.profili add column if not exists guadagno boolean;

-- Tecnico collegato all'utente (senza collegamenti automatici: si usa nelle regole di lettura)
create or replace function public.mio_tecnico_id() returns bigint
language sql stable security definer set search_path = public as $$
  select t.id from public.tecnici t
   where t.utente_id = auth.uid() and t.eliminato_il is null order by t.id limit 1
$$;
grant execute on function public.mio_tecnico_id() to authenticated;

-- "Quali vede" dell'utente in una sezione (gli admin vedono tutto)
create or replace function public.portata(p_sezione text) returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then 'tutti'
    else coalesce((select pe.portata from public.permessi pe where pe.utente_id = auth.uid() and pe.sezione = p_sezione), 'tutti') end
$$;
grant execute on function public.portata(text) to authenticated;

-- Clienti per cui l'utente ha lavorato (suoi rapportini o richieste assegnate a lui)
create or replace function public.miei_clienti() returns setof bigint
language sql stable security definer set search_path = public as $$
  select r.cliente_id from public.rapporti r
   where r.cliente_id is not null and r.eliminato_il is null
     and (r.tecnico_id = public.mio_tecnico_id() or r.creato_da = auth.uid())
  union
  select q.cliente_id from public.richieste q
   where q.cliente_id is not null and q.tecnico_id = public.mio_tecnico_id()
$$;
grant execute on function public.miei_clienti() to authenticated;

-- ----- Rapportini -----
drop policy if exists rapporti_vedere on public.rapporti;
create policy rapporti_vedere on public.rapporti for select using (
  public.puo('rapporti', 'vedere') and (
    (select public.portata('rapporti')) = 'tutti'
    or tecnico_id = (select public.mio_tecnico_id())
    or creato_da = auth.uid()
    or ((select public.portata('rapporti')) = 'propri_clienti' and cliente_id in (select public.miei_clienti()))
  ));
drop policy if exists rapporti_modificare on public.rapporti;
create policy rapporti_modificare on public.rapporti for update
  using (public.puo('rapporti', 'modificare') and (
    (select public.portata('rapporti')) = 'tutti'
    or tecnico_id = (select public.mio_tecnico_id()) or creato_da = auth.uid()))
  with check (public.puo('rapporti', 'modificare'));
drop policy if exists rapporti_eliminare on public.rapporti;
create policy rapporti_eliminare on public.rapporti for delete using (
  public.puo('rapporti', 'eliminare') and (
    (select public.portata('rapporti')) = 'tutti'
    or tecnico_id = (select public.mio_tecnico_id()) or creato_da = auth.uid()));

-- Righe (materiali) visibili solo dei rapportini visibili
drop policy if exists righe_rapporto_vedere on public.righe_rapporto;
create policy righe_rapporto_vedere on public.righe_rapporto for select using (
  public.puo('rapporti', 'vedere')
  and exists (select 1 from public.rapporti r where r.id = righe_rapporto.rapporto_id));

-- ----- DDT di acquisto -----
drop policy if exists ddt_acquisto_vedere on public.ddt_acquisto;
create policy ddt_acquisto_vedere on public.ddt_acquisto for select using (
  public.puo('ddt_acquisto', 'vedere') and (
    (select public.portata('ddt_acquisto')) = 'tutti'
    or tecnico_id = (select public.mio_tecnico_id()) or creato_da = auth.uid()));
drop policy if exists ddt_acquisto_modificare on public.ddt_acquisto;
create policy ddt_acquisto_modificare on public.ddt_acquisto for update
  using (public.puo('ddt_acquisto', 'modificare') and (
    (select public.portata('ddt_acquisto')) = 'tutti'
    or tecnico_id = (select public.mio_tecnico_id()) or creato_da = auth.uid()))
  with check (public.puo('ddt_acquisto', 'modificare'));
drop policy if exists ddt_acquisto_eliminare on public.ddt_acquisto;
create policy ddt_acquisto_eliminare on public.ddt_acquisto for delete using (
  public.puo('ddt_acquisto', 'eliminare') and (
    (select public.portata('ddt_acquisto')) = 'tutti'
    or tecnico_id = (select public.mio_tecnico_id()) or creato_da = auth.uid()));

drop policy if exists righe_ddt_acquisto_vedere on public.righe_ddt_acquisto;
create policy righe_ddt_acquisto_vedere on public.righe_ddt_acquisto for select using (
  public.puo('ddt_acquisto', 'vedere')
  and exists (select 1 from public.ddt_acquisto d where d.id = righe_ddt_acquisto.ddt_id));

-- ----- Richieste di intervento (con "solo le sue" vede anche quelle ancora da assegnare, per prenderle in carico) -----
drop policy if exists richieste_vedere on public.richieste;
create policy richieste_vedere on public.richieste for select using (
  public.puo('richieste', 'vedere') and (
    (select public.portata('richieste')) = 'tutti'
    or tecnico_id is null
    or tecnico_id = (select public.mio_tecnico_id())
    or presa_in_carico_da = auth.uid()));
drop policy if exists richieste_modificare on public.richieste;
create policy richieste_modificare on public.richieste for update
  using (public.puo('richieste', 'modificare') and (
    (select public.portata('richieste')) = 'tutti'
    or tecnico_id is null or tecnico_id = (select public.mio_tecnico_id()) or presa_in_carico_da = auth.uid()))
  with check (public.puo('richieste', 'modificare'));

notify pgrst, 'reload schema';
