-- Menu PAGAMENTI: "Confronta preventivi" (preventivo contro i rapportini che lo citano in "Rif. Preventivo").
-- La vedono gli amministratori; agli altri utenti si può dare il permesso "vedere" da Utenti e permessi.
insert into public.sezioni (chiave, etichetta, gruppo, ordine) values
  ('confronta_preventivi', 'Confronta preventivi', 'PAGAMENTI', 145)
on conflict (chiave) do nothing;
