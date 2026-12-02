-- =====================================================================
--  Joyería ARIGA - Actualización 42: MOVIMIENTOS DE CAJA CON APROBACIÓN
--  * Los vendedores registran sus movimientos manuales de caja menor
--    (entradas o salidas) como SOLICITUD: no afectan la caja hasta que el
--    administrador los apruebe. Al aprobar, el movimiento pasa a la caja.
--  * Lo que registra el administrador entra directo (sin aprobación).
--  * Las entradas automáticas (ventas en efectivo, cobros en efectivo,
--    cuadres) siguen igual.
--  * El vendedor ya no puede registrar ni borrar movimientos directamente en
--    la caja; puede borrar su solicitud mientras esté pendiente.
--
--  Ejecutar en Supabase > SQL Editor DESPUÉS de 41. Se puede repetir.
-- =====================================================================

create table if not exists tiendaariga.caja_solicitudes (
  id             bigint generated always as identity primary key,
  fecha          date not null default ((now() at time zone 'America/Guatemala')::date),
  usuario_id     uuid not null references tiendaariga.perfiles(id) on delete cascade,
  tipo           text not null check (tipo in ('ENTRADA', 'SALIDA')),
  valor          numeric(14,2) not null check (valor > 0),
  concepto       text,
  observaciones  text,
  estado         text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'APROBADO', 'RECHAZADO')),
  creado_por     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  revisado_por   uuid references auth.users(id) on delete set null,
  revisado_en    timestamptz,
  nota           text,
  caja_id        bigint references tiendaariga.caja_menor(id) on delete set null
);
create index if not exists caja_solicitudes_estado_idx on tiendaariga.caja_solicitudes (estado, usuario_id);

alter table tiendaariga.caja_solicitudes enable row level security;
grant select, insert, delete on tiendaariga.caja_solicitudes to authenticated;
drop policy if exists "caja_sol_ver" on tiendaariga.caja_solicitudes;
create policy "caja_sol_ver" on tiendaariga.caja_solicitudes for select to authenticated
  using ((select tiendaariga.usuario_activo())
         and ((select tiendaariga.es_admin()) or usuario_id = (select auth.uid()) or tiendaariga.es_de_mi_equipo(usuario_id)));
drop policy if exists "caja_sol_registrar" on tiendaariga.caja_solicitudes;
create policy "caja_sol_registrar" on tiendaariga.caja_solicitudes for insert to authenticated
  with check ((select tiendaariga.usuario_activo()) and usuario_id = (select auth.uid()) and estado = 'PENDIENTE'
              and revisado_por is null and caja_id is null);
drop policy if exists "caja_sol_borrar" on tiendaariga.caja_solicitudes;
create policy "caja_sol_borrar" on tiendaariga.caja_solicitudes for delete to authenticated
  using (estado = 'PENDIENTE' and ((select tiendaariga.es_admin()) or creado_por = (select auth.uid())));

-- En la caja solo registra / borra movimientos manuales el administrador
drop policy if exists "caja_registrar" on tiendaariga.caja_menor;
create policy "caja_registrar" on tiendaariga.caja_menor for insert to authenticated
  with check ((select tiendaariga.es_admin()) and origen = 'MANUAL');
drop policy if exists "caja_borrar" on tiendaariga.caja_menor;
create policy "caja_borrar" on tiendaariga.caja_menor for delete to authenticated
  using ((select tiendaariga.es_admin()) and origen = 'MANUAL');

-- Aprobar o rechazar una solicitud (solo administrador)
create or replace function tiendaariga.revisar_movimiento_caja(p_id bigint, p_aprobar boolean, p_nota text default null)
returns tiendaariga.caja_solicitudes
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare s caja_solicitudes; v_caja bigint;
begin
  if not es_admin() then raise exception 'Solo el administrador aprueba movimientos de caja.'; end if;
  select * into s from caja_solicitudes where id = p_id for update;
  if not found then raise exception 'La solicitud % no existe.', p_id; end if;
  if s.estado <> 'PENDIENTE' then raise exception 'La solicitud % ya fue %.', p_id, lower(s.estado); end if;
  if p_aprobar then
    insert into caja_menor (fecha, usuario_id, tipo, origen, valor, concepto, observaciones, creado_por)
    values (s.fecha, s.usuario_id, s.tipo, 'MANUAL', s.valor, s.concepto,
            concat_ws(' · ', nullif(trim(s.observaciones), ''), 'Aprobado por administración', nullif(trim(p_nota), '')),
            s.creado_por)
    returning id into v_caja;
  elsif coalesce(trim(p_nota), '') = '' then
    raise exception 'Escriba el motivo del rechazo.';
  end if;
  update caja_solicitudes
     set estado = case when p_aprobar then 'APROBADO' else 'RECHAZADO' end,
         revisado_por = auth.uid(), revisado_en = now(), nota = nullif(trim(p_nota), ''), caja_id = v_caja
   where id = p_id returning * into s;
  return s;
end;
$$;
revoke execute on function tiendaariga.revisar_movimiento_caja(bigint, boolean, text) from public, anon;
grant  execute on function tiendaariga.revisar_movimiento_caja(bigint, boolean, text) to authenticated;

-- Detalle con nombres
create or replace view tiendaariga.caja_solicitudes_detalle
with (security_invoker = true) as
select s.*, coalesce(u.nombre, u.usuario) as usuario, u.tienda,
       coalesce(c.nombre, c.usuario) as registrado_por, coalesce(r.nombre, r.usuario) as revisado_por_nombre
from tiendaariga.caja_solicitudes s
join tiendaariga.perfiles u on u.id = s.usuario_id
left join tiendaariga.perfiles c on c.id = s.creado_por
left join tiendaariga.perfiles r on r.id = s.revisado_por;
grant select on tiendaariga.caja_solicitudes_detalle to authenticated;

notify pgrst, 'reload schema';
