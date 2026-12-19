-- "Aggiungi da DDT": accanto a ogni DDT si vedono i primi materiali (descrizione e quantità),
-- così si riconosce il DDT senza aprirlo. Aggiunge la colonna "materiali" (massimo 4 voci).
-- Si può rieseguire.

drop function if exists public.ddt_per_rapportino(date, date, text, int);
create function public.ddt_per_rapportino(p_dal date default null, p_al date default null, p_cerca text default null, p_limite int default 200)
returns table (id bigint, data date, numero_ddt text, fornitore text, tecnico_id bigint, tecnico text, righe int, righe_prese int, materiali text[])
language sql stable security definer set search_path = public as $$
  select d.id, d.data, d.numero_ddt, f.nome, d.tecnico_id, t.nome,
         (select count(*)::int from righe_ddt_acquisto r where r.ddt_id = d.id and not r.servizio),
         (select count(*)::int from righe_ddt_acquisto r cross join lateral public.prese_riga_ddt(r.id) pr
           where r.ddt_id = d.id and not r.servizio and pr.quantita >= coalesce(r.quantita, 0) and pr.quantita > 0),
         (select array_agg(x.voce order by x.id) from (
            select r.id,
                   trim(coalesce(replace(trim_scale(r.quantita)::text, '.', ',') || ' ', '')
                        || coalesce(nullif(trim(r.unita_misura), '') || ' ', '')
                        || coalesce(nullif(trim(r.descrizione), ''), '(senza descrizione)')) as voce
            from righe_ddt_acquisto r
            where r.ddt_id = d.id and not r.servizio
            order by r.id
            limit 4) x)
  from ddt_acquisto d
  left join fornitori f on f.id = d.fornitore_id
  left join tecnici t on t.id = d.tecnico_id
  where (public.puo('rapporti', 'creare') or public.puo('rapporti', 'modificare') or public.puo('ddt_acquisto', 'vedere'))
    and d.eliminato_il is null
    and (p_dal is null or d.data >= p_dal)
    and (p_al is null or d.data <= p_al)
    and (coalesce(p_cerca, '') = ''
      or f.nome ilike '%' || p_cerca || '%' or d.numero_ddt ilike '%' || p_cerca || '%' or t.nome ilike '%' || p_cerca || '%'
      or exists (select 1 from righe_ddt_acquisto r where r.ddt_id = d.id and r.descrizione ilike '%' || p_cerca || '%'))
  order by d.data desc, d.id desc
  limit least(greatest(coalesce(p_limite, 200), 1), 500)
$$;

grant execute on function public.ddt_per_rapportino(date, date, text, int) to authenticated;

notify pgrst, 'reload schema';
