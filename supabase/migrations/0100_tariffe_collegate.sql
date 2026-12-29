-- =====================================================================
-- Tariffe dei preventivi collegate a quelle dei rapportini: una tariffa del preventivo
-- può "seguire" una tariffa dei rapportini e ne prende sempre il prezzo all'ora.
-- I preventivi già fatti non cambiano. Serve lo script 0035. Si può rieseguire.
-- =====================================================================

alter table public.tariffe_preventivo add column if not exists segue_tariffa text
  references public.tariffe(nome) on update cascade on delete set null;

-- Collegata (o ricollegata): prende subito il prezzo della tariffa dei rapportini
create or replace function public.tariffa_preventivo_segue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.segue_tariffa is not null then
    select coalesce(t.tariffa_oraria, 0) into new.prezzo_ora from tariffe t where t.nome = new.segue_tariffa;
  end if;
  return new;
end $$;
drop trigger if exists tariffe_preventivo_segue on public.tariffe_preventivo;
create trigger tariffe_preventivo_segue before insert or update on public.tariffe_preventivo
  for each row execute function public.tariffa_preventivo_segue();

-- Cambia il prezzo all'ora nei rapportini: cambia anche nelle tariffe dei preventivi collegate
create or replace function public.tariffa_rapportino_aggiorna_preventivi() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tariffa_oraria is distinct from old.tariffa_oraria then
    update tariffe_preventivo set prezzo_ora = coalesce(new.tariffa_oraria, 0) where segue_tariffa = new.nome;
  end if;
  return null;
end $$;
drop trigger if exists tariffe_aggiorna_preventivi on public.tariffe;
create trigger tariffe_aggiorna_preventivi after update on public.tariffe
  for each row execute function public.tariffa_rapportino_aggiorna_preventivi();

-- Prima volta: si collegano le tariffe dei preventivi che hanno già lo stesso prezzo di una sola tariffa dei rapportini
-- (preferendo quella chiamata "Standard"); le altre si collegano a mano dalla pagina Tariffe e costi orari
update public.tariffe_preventivo p set segue_tariffa = x.nome
from (
  select distinct on (p2.id) p2.id, t.nome
  from public.tariffe_preventivo p2 join public.tariffe t on t.tariffa_oraria = p2.prezzo_ora
  order by p2.id, (t.nome ilike '%standard%') desc, t.ordine
) x
where p.id = x.id and p.segue_tariffa is null;

notify pgrst, 'reload schema';
