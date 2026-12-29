-- Ajustes generales del ERP (clave → valor). Primer uso: TC fijo de Cobranza.
create table if not exists public.erp_ajustes (
  clave text primary key,
  valor jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.app_users(id)
);
alter table public.erp_ajustes enable row level security;
revoke all on public.erp_ajustes from anon;
grant select, insert, update on public.erp_ajustes to authenticated;
create policy erp_ajustes_select on public.erp_ajustes for select to authenticated using ((select usuario_real()));
create policy erp_ajustes_insert on public.erp_ajustes for insert to authenticated with check ((select es_area(array['Administracion'])));
create policy erp_ajustes_update on public.erp_ajustes for update to authenticated using ((select es_area(array['Administracion']))) with check ((select es_area(array['Administracion'])));
alter table public.erp_ajustes alter column updated_by set default public.mi_app_user();
