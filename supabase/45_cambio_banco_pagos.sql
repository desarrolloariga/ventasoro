-- =====================================================================
--  Joyería ARIGA - Actualización 45: CAMBIO DE BANCO DE UN PAGO (AUDITADO)
--  * El administrador puede corregir el banco (método de pago) de un pago
--    desde Verificación de pagos, con un motivo obligatorio
--    (función cambiar_banco_pago).
--  * Todo cambio de banco de un pago queda en la bitácora pagos_cambios_banco:
--    banco anterior, banco nuevo, motivo, usuario y fecha/hora (también en
--    hora de Guatemala). La llena un trigger, así que también se registran
--    los cambios hechos desde otras pantallas (p. ej. Histórico).
--  * Si el cambio entra o sale de EFECTIVO, la caja menor de quien registró
--    el pago se ajusta sola (trigger del script 43).
--  * Solo el administrador ve la bitácora.
--
--  Ejecutar en Supabase > SQL Editor DESPUÉS de 44. Se puede repetir.
-- =====================================================================

create table if not exists tiendaariga.pagos_cambios_banco (
  id               bigint generated always as identity primary key,
  pago_id          bigint not null references tiendaariga.pagos(id) on delete cascade,
  recibo           uuid,
  metodo_anterior  text,
  metodo_nuevo     text,
  motivo           text not null,
  cambiado_por     uuid default auth.uid() references auth.users(id) on delete set null,
  cambiado_en      timestamptz not null default now(),
  hora_guatemala   timestamp not null default (now() at time zone 'America/Guatemala')
);
create index if not exists pagos_cambios_banco_pago_idx on tiendaariga.pagos_cambios_banco (pago_id);

alter table tiendaariga.pagos_cambios_banco enable row level security;
grant select on tiendaariga.pagos_cambios_banco to authenticated;
drop policy if exists "cambios_banco_ver" on tiendaariga.pagos_cambios_banco;
create policy "cambios_banco_ver" on tiendaariga.pagos_cambios_banco for select to authenticated
  using ((select tiendaariga.es_admin()));

-- Registra cualquier cambio de banco de un pago. El motivo lo deja
-- cambiar_banco_pago en la variable de la transacción "ariga.motivo_banco".
create or replace function tiendaariga.registrar_cambio_banco()
returns trigger
language plpgsql
security definer
set search_path = tiendaariga
as $$
begin
  if new.metodo_pago is distinct from old.metodo_pago then
    insert into pagos_cambios_banco (pago_id, recibo, metodo_anterior, metodo_nuevo, motivo, cambiado_por)
    values (new.id, new.recibo, old.metodo_pago, new.metodo_pago,
            coalesce(nullif(current_setting('ariga.motivo_banco', true), ''), 'Cambio desde otra pantalla (sin motivo)'),
            auth.uid());
  end if;
  return new;
end;
$$;
revoke execute on function tiendaariga.registrar_cambio_banco() from public, anon, authenticated;
drop trigger if exists pagos_cambio_banco on tiendaariga.pagos;
create trigger pagos_cambio_banco
  after update of metodo_pago on tiendaariga.pagos
  for each row execute function tiendaariga.registrar_cambio_banco();

-- Cambiar el banco de un pago (todas las partes de un mismo recibo)
create or replace function tiendaariga.cambiar_banco_pago(p_ids bigint[], p_metodo text, p_motivo text)
returns int
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare
  v_metodo text;
  n int;
begin
  if not es_admin() then
    raise exception 'Solo el administrador puede cambiar el banco de un pago.';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Escriba el motivo del cambio de banco.';
  end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then
    raise exception 'No hay pagos para cambiar.';
  end if;
  select nombre into v_metodo from metodos_pago
   where upper(trim(nombre)) = upper(trim(coalesce(p_metodo, ''))) and activo;
  if v_metodo is null then
    raise exception 'El banco o método "%" no existe o está inactivo.', p_metodo;
  end if;
  if not exists (select 1 from pagos where id = any(p_ids) and metodo_pago is distinct from v_metodo) then
    raise exception 'El pago ya está registrado en %.', v_metodo;
  end if;

  perform set_config('ariga.motivo_banco', trim(p_motivo), true);
  update pagos set metodo_pago = v_metodo
   where id = any(p_ids) and metodo_pago is distinct from v_metodo;
  get diagnostics n = row_count;
  perform set_config('ariga.motivo_banco', '', true);
  return n;
end;
$$;
revoke execute on function tiendaariga.cambiar_banco_pago(bigint[], text, text) from public, anon;
grant  execute on function tiendaariga.cambiar_banco_pago(bigint[], text, text) to authenticated;

-- Bitácora con nombres (para la pantalla)
create or replace view tiendaariga.pagos_cambios_banco_detalle
with (security_invoker = true) as
select c.id, c.pago_id, c.recibo, c.metodo_anterior, c.metodo_nuevo, c.motivo,
       c.cambiado_por, coalesce(u.nombre, u.usuario, u.email) as cambiado_por_nombre,
       c.cambiado_en, c.hora_guatemala
from tiendaariga.pagos_cambios_banco c
left join tiendaariga.perfiles u on u.id = c.cambiado_por;
grant select on tiendaariga.pagos_cambios_banco_detalle to authenticated;

notify pgrst, 'reload schema';
