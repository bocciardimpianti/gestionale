-- Confronta preventivi: materiale del preventivo abbinato a mano a un materiale simile installato nei rapportini.
alter table public.preventivi add column if not exists abbinamenti_confronto jsonb not null default '{}'::jsonb;
