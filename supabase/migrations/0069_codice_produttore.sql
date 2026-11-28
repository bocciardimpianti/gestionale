-- Materiali: codice del produttore (es. MSZ-AY20VGKP, ST17322), letto dai DDT e dalle offerte dei fornitori.
-- Con questo la ricerca delle foto trova quasi sempre l'articolo esatto.
alter table public.materiali add column if not exists codice_produttore text;
create index if not exists materiali_codice_produttore_idx on public.materiali (codice_produttore);
notify pgrst, 'reload schema';
