-- Menu PAGAMENTI: "Consulente IA" (analisi dei numeri dell'azienda con Claude: dove si spende troppo, cosa migliorare).
-- La vedono gli amministratori; agli altri utenti si può dare il permesso "vedere" da Utenti e permessi.
insert into public.sezioni (chiave, etichetta, gruppo, ordine) values
  ('consulente', 'Consulente IA', 'PAGAMENTI', 150)
on conflict (chiave) do nothing;
