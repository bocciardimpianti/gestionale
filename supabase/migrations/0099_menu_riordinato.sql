-- =====================================================================
-- Menu laterale riordinato per argomento (gruppi e ordine delle voci).
-- Cambia solo titoli dei gruppi e posizione: permessi e dati restano uguali. Si può rieseguire.
-- =====================================================================
update public.sezioni s set gruppo = v.gruppo, ordine = v.ordine
from (values
  ('home',                 'PRINCIPALE',            10),
  ('bacheca',              'PRINCIPALE',            20),
  ('agenda',               'PRINCIPALE',            30),
  ('start_tecnici',        'PRINCIPALE',            40),
  ('richieste',            'INTERVENTI',           110),
  ('rapporti',             'INTERVENTI',           120),
  ('impianti',             'INTERVENTI',           130),
  ('fgas',                 'INTERVENTI',           140),
  ('preventivi',           'PREVENTIVI E PROGETTI', 210),
  ('preventivi_fornitori', 'PREVENTIVI E PROGETTI', 220),
  ('confronta_preventivi', 'PREVENTIVI E PROGETTI', 230),
  ('progetti_documenti',   'PREVENTIVI E PROGETTI', 240),
  ('ddt_acquisto',         'ACQUISTI E MAGAZZINO',  310),
  ('materiali',            'ACQUISTI E MAGAZZINO',  320),
  ('clienti',              'ANAGRAFICHE',           410),
  ('fornitori',            'ANAGRAFICHE',           420),
  ('tecnici',              'ANAGRAFICHE',           430),
  ('conti_clienti',        'CONTABILITÀ',           510),
  ('scadenziario',         'CONTABILITÀ',           520),
  ('spese_aziendali',      'CONTABILITÀ',           530),
  ('consulente',           'ANALISI E CONTROLLI',   610),
  ('controlli',            'ANALISI E CONTROLLI',   620)
) as v(chiave, gruppo, ordine)
where s.chiave = v.chiave;

notify pgrst, 'reload schema';
