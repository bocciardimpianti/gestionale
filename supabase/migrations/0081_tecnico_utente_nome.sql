-- 0081: collegamento automatico utente → tecnico anche quando il tecnico ha solo il nome
-- (es. utente "Claudio Adobbato" o claudio.adobbato@… → tecnico "Claudio"): tutte le parole del nome del tecnico
-- devono esserci nel nome o nell'e-mail dell'utente, e il tecnico così trovato dev'essere uno solo.

create or replace function public.mio_tecnico() returns table (id bigint, nome text)
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_nome text;
  v_quanti int;
  p record;
  mie text[];
begin
  if auth.uid() is null then return; end if;
  select t.id, t.nome into v_id, v_nome from tecnici t
   where t.utente_id = auth.uid() and t.eliminato_il is null order by t.id limit 1;
  if v_id is null then
    select pr.nome, pr.email into p from profili pr where pr.id = auth.uid() and pr.attivo;
    if p is null then return; end if;
    -- Parole del nome dell'utente e della sua e-mail (prima della @)
    mie := string_to_array(trim(public.parole_nome(p.nome) || ' ' || public.parole_nome(split_part(p.email, '@', 1))), ' ');
    -- 1) stesso nome completo  2) nome del tecnico contenuto in quello dell'utente (es. solo "Claudio")
    select count(*), min(t.id) into v_quanti, v_id from tecnici t
     where t.eliminato_il is null and t.utente_id is null and t.nome !~* 'amministrazione'
       and public.parole_nome(t.nome) <> ''
       and (public.parole_nome(t.nome) = public.parole_nome(p.nome)
            or public.parole_nome(t.nome) = public.parole_nome(split_part(p.email, '@', 1)));
    if v_quanti <> 1 then
      select count(*), min(t.id) into v_quanti, v_id from tecnici t
       where t.eliminato_il is null and t.utente_id is null and t.nome !~* 'amministrazione'
         and public.parole_nome(t.nome) <> ''
         and string_to_array(public.parole_nome(t.nome), ' ') <@ mie;
    end if;
    if v_quanti <> 1 then return; end if;
    update tecnici set utente_id = auth.uid() where tecnici.id = v_id;
    select t.nome into v_nome from tecnici t where t.id = v_id;
  end if;
  id := v_id; nome := v_nome;
  return next;
end $$;
grant execute on function public.mio_tecnico() to authenticated;
