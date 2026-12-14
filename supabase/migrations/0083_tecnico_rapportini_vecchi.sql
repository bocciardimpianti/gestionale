-- 0083: rapportini vecchi (importati da ReportOne) con il nome del tecnico scritto ma senza tecnico collegato:
-- si collega il tecnico dell'anagrafica con lo stesso nome (anche nome e cognome invertiti, solo il nome,
-- o uno degli "altri nomi" del tecnico). Solo quando il tecnico che corrisponde è uno solo.
with nomi as (
  -- ogni nome con cui si riconosce un tecnico: il nome e gli altri nomi (separati da virgola)
  select t.id, public.parole_nome(n) as parole
    from public.tecnici t
    cross join lateral unnest(array[t.nome] || coalesce(string_to_array(t.altri_nomi, ','), '{}')) n
   where t.eliminato_il is null and t.nome !~* 'amministrazione' and public.parole_nome(n) <> ''
),
vecchi as (
  select distinct tecnico_vecchio as nome, public.parole_nome(tecnico_vecchio) as parole
    from public.rapporti
   where tecnico_id is null and coalesce(trim(tecnico_vecchio), '') <> ''
),
abbinati as (
  -- prima lo stesso nome, poi tutte le parole del tecnico dentro il nome scritto (es. "Claudio" in "Claudio A.")
  select v.nome,
         coalesce(
           (select min(n.id) from nomi n where n.parole = v.parole having count(distinct n.id) = 1),
           (select min(n.id) from nomi n where string_to_array(n.parole, ' ') <@ string_to_array(v.parole, ' ') having count(distinct n.id) = 1),
           -- o il nome scritto dentro quello del tecnico (es. "Stefano" → "Stefano Neri")
           (select min(n.id) from nomi n where string_to_array(v.parole, ' ') <@ string_to_array(n.parole, ' ') having count(distinct n.id) = 1)
         ) as tecnico_id
    from vecchi v
)
update public.rapporti r set tecnico_id = a.tecnico_id
  from abbinati a
 where r.tecnico_id is null and r.tecnico_vecchio = a.nome and a.tecnico_id is not null;

-- Nomi rimasti senza tecnico (da aggiungere negli "altri nomi" del tecnico giusto, poi rilanciare lo script)
select tecnico_vecchio as nome_scritto, count(*) as rapportini
  from public.rapporti
 where tecnico_id is null and coalesce(trim(tecnico_vecchio), '') <> '' and eliminato_il is null
 group by tecnico_vecchio order by count(*) desc;
