-- Impianto fotovoltaico: elenco dei pannelli uno per uno (Pannello 1, 2, 3…) con il numero di serie
-- del pannello e quello del suo ottimizzatore. Formato: [{"pannello": "PNA…", "ottimizzatore": "…"}, …]
-- Si può rieseguire.

alter table public.impianti add column if not exists fv_moduli jsonb;

notify pgrst, 'reload schema';
