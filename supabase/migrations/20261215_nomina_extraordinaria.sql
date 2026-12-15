-- Nómina extraordinaria: aguinaldo y bonos de fin de año (2026-12-15)
-- Un pago extraordinario es un payroll_period más, con tipo 'aguinaldo' o 'bono'
-- y frequency NULL (incluye semanales y quincenales). Así cuenta igual que la
-- nómina normal en Finanzas, Analíticos, el MCP y el flujo de efectivo, que
-- leen neto_a_pagar_cfdi (transferencia) y total_efectivo_final (efectivo).
-- La pantalla de Períodos busca por frequency + period_start, así que nunca
-- abre uno de estos por error.
alter table public.payroll_periods
  add column if not exists tipo text not null default 'ordinaria',
  add column if not exists titulo text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'payroll_periods_tipo_check') then
    alter table public.payroll_periods add constraint payroll_periods_tipo_check
      check (tipo in ('ordinaria', 'aguinaldo', 'bono'));
  end if;
end $$;

create index if not exists idx_payroll_periods_tipo on public.payroll_periods (tipo) where tipo <> 'ordinaria';
