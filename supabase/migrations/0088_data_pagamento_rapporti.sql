-- Conti Clienti: stessa data di pagamento su più rapportini scelti.
-- "Pagati il …" = segnati pagati con quella data; "Da pagare entro il …" = restano da riscuotere con la data prevista.

create or replace function public.imposta_pagamento_rapporti(p_rapporti bigint[], p_data date, p_pagati boolean)
returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not (public.puo('conti_clienti', 'modificare') or public.puo('rapporti', 'modificare')) then
    raise exception 'Non hai il permesso di cambiare il pagamento dei rapportini';
  end if;
  if p_pagati and p_data is null then
    raise exception 'Scegli la data di pagamento';
  end if;
  update rapporti set pagata = coalesce(p_pagati, false), data_pagamento = p_data
  where id = any(p_rapporti) and eliminato_il is null;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function public.imposta_pagamento_rapporti(bigint[], date, boolean) to authenticated;

-- Elenco dei rapportini da riscuotere del cliente, ora con la data di pagamento prevista
drop function if exists public.rapporti_da_riscuotere_cliente(bigint);
create function public.rapporti_da_riscuotere_cliente(p_cliente bigint)
returns table (id bigint, numero int, data date, tecnico text, attivita text, importo numeric, non_approvato numeric, fatto_conto text, conteggiato_il date, data_pagamento date)
language sql stable security definer set search_path = public as $$
  select r.id, r.numero, r.data, t.nome, r.attivita, public.importo_rapporto(r), coalesce(r.totale_non_approvato, 0), r.fatto_conto, r.conteggiato_il, r.data_pagamento
  from rapporti r left join tecnici t on t.id = r.tecnico_id
  where public.puo('conti_clienti', 'vedere') and r.cliente_id = p_cliente
    and r.eliminato_il is null and not r.pagata and r.data <= current_date
    and (public.importo_rapporto(r) > 0 or coalesce(r.totale_non_approvato, 0) > 0)
  order by r.data, r.id
$$;

grant execute on function public.rapporti_da_riscuotere_cliente(bigint) to authenticated;

notify pgrst, 'reload schema';
