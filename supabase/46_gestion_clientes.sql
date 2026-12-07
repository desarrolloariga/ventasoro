-- =====================================================================
--  Joyería ARIGA - Actualización 46: GESTIÓN DE CLIENTES (ADMINISTRADOR)
--  * gestion_clientes(): cada cliente con sus movimientos (pedidos, pagos,
--    devoluciones), saldo y última actividad, para el módulo del admin.
--  * eliminar_cliente(): borra un cliente SIN movimientos, con motivo.
--  * unir_clientes(): para duplicados. Pasa las ventas, pagos y devoluciones
--    del cliente que sobra al cliente correcto y luego lo borra, con motivo.
--  * Bitácora clientes_eliminados: copia completa de los datos del cliente,
--    acción (ELIMINADO / UNIDO), a quién se unió, cuántos movimientos se
--    pasaron, motivo, usuario y fecha/hora (también en hora de Guatemala).
--  * Solo el administrador usa estas funciones y ve la bitácora.
--
--  Ejecutar en Supabase > SQL Editor DESPUÉS de 45. Se puede repetir.
-- =====================================================================

create table if not exists tiendaariga.clientes_eliminados (
  id              bigint generated always as identity primary key,
  cliente_id      bigint not null,
  nombre          text,
  datos           jsonb not null,
  accion          text not null check (accion in ('ELIMINADO', 'UNIDO')),
  unido_a         bigint,
  unido_a_nombre  text,
  movidos         jsonb,
  motivo          text not null,
  eliminado_por   uuid default auth.uid() references auth.users(id) on delete set null,
  eliminado_en    timestamptz not null default now(),
  hora_guatemala  timestamp not null default (now() at time zone 'America/Guatemala')
);
create index if not exists clientes_eliminados_cliente_idx on tiendaariga.clientes_eliminados (cliente_id);

alter table tiendaariga.clientes_eliminados enable row level security;
grant select on tiendaariga.clientes_eliminados to authenticated;
drop policy if exists "clientes_eliminados_ver" on tiendaariga.clientes_eliminados;
create policy "clientes_eliminados_ver" on tiendaariga.clientes_eliminados for select to authenticated
  using ((select tiendaariga.es_admin()));

create or replace view tiendaariga.clientes_eliminados_detalle
with (security_invoker = true) as
select e.id, e.cliente_id, e.nombre, e.datos, e.accion, e.unido_a, e.unido_a_nombre, e.movidos, e.motivo,
       e.eliminado_por, coalesce(u.nombre, u.usuario, u.email) as eliminado_por_nombre,
       e.eliminado_en, e.hora_guatemala
from tiendaariga.clientes_eliminados e
left join tiendaariga.perfiles u on u.id = e.eliminado_por;
grant select on tiendaariga.clientes_eliminados_detalle to authenticated;

-- Movimientos y saldo de cada cliente (solo admin)
create or replace function tiendaariga.gestion_clientes()
returns table (id bigint, pedidos int, lineas int, pagos int, devoluciones int,
               total_ventas numeric, total_pagos numeric, saldo numeric, ultima_actividad date)
language plpgsql stable
security definer
set search_path = tiendaariga
as $$
begin
  if not es_admin() then
    raise exception 'Solo el administrador puede gestionar clientes.';
  end if;
  return query
  with v as (select cliente_id, count(distinct coalesce(nullif(trim(envio), ''), pedido_id))::int pedidos,
                    count(*)::int lineas, max(fecha_venta) ultima
               from ventas where cliente_id is not null group by cliente_id),
       p as (select cliente_id, count(*)::int pagos, max(fecha_pago) ultima
               from pagos where cliente_id is not null group by cliente_id),
       d as (select cliente_id, count(*)::int devoluciones, max(fecha_devolucion) ultima
               from devoluciones where cliente_id is not null group by cliente_id)
  select c.id, coalesce(v.pedidos, 0), coalesce(v.lineas, 0), coalesce(p.pagos, 0), coalesce(d.devoluciones, 0),
         coalesce(cc.total_ventas, 0)::numeric, coalesce(cc.total_pagos, 0)::numeric, coalesce(cc.saldo, 0)::numeric,
         greatest(v.ultima, p.ultima, d.ultima)
    from clientes c
    left join v on v.cliente_id = c.id
    left join p on p.cliente_id = c.id
    left join d on d.cliente_id = c.id
    left join cartera_clientes cc on cc.codigo = c.id;
end;
$$;
revoke execute on function tiendaariga.gestion_clientes() from public, anon;
grant  execute on function tiendaariga.gestion_clientes() to authenticated;

-- Borrar un cliente sin movimientos
create or replace function tiendaariga.eliminar_cliente(p_cliente bigint, p_motivo text)
returns void
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare
  c clientes;
  nv int; np int; nd int;
begin
  if not es_admin() then
    raise exception 'Solo el administrador puede borrar clientes.';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Escriba el motivo por el que se borra el cliente.';
  end if;
  select * into c from clientes where id = p_cliente for update;
  if not found then raise exception 'El cliente % no existe.', p_cliente; end if;
  select count(*) into nv from ventas where cliente_id = p_cliente;
  select count(*) into np from pagos where cliente_id = p_cliente;
  select count(*) into nd from devoluciones where cliente_id = p_cliente;
  if nv + np + nd > 0 then
    raise exception 'El cliente % tiene % línea(s) de venta, % pago(s) y % devolución(es). No se puede borrar: únalo con el cliente correcto.',
      p_cliente, nv, np, nd;
  end if;
  insert into clientes_eliminados (cliente_id, nombre, datos, accion, motivo)
  values (c.id, c.nombre, to_jsonb(c), 'ELIMINADO', trim(p_motivo));
  delete from clientes where id = p_cliente;
end;
$$;
revoke execute on function tiendaariga.eliminar_cliente(bigint, text) from public, anon;
grant  execute on function tiendaariga.eliminar_cliente(bigint, text) to authenticated;

-- Unir un cliente duplicado con el correcto: sus movimientos pasan al correcto y el duplicado se borra
create or replace function tiendaariga.unir_clientes(p_origen bigint, p_destino bigint, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare
  o clientes;
  d clientes;
  nv int; np int; nd int;
  mov jsonb;
begin
  if not es_admin() then
    raise exception 'Solo el administrador puede unir clientes.';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Escriba el motivo por el que se unen los clientes.';
  end if;
  if p_origen is not distinct from p_destino then
    raise exception 'Elija un cliente distinto para unir.';
  end if;
  select * into o from clientes where id = p_origen for update;
  if not found then raise exception 'El cliente % no existe.', p_origen; end if;
  select * into d from clientes where id = p_destino for update;
  if not found then raise exception 'El cliente % no existe.', p_destino; end if;

  update ventas set cliente_id = d.id, cliente = d.nombre where cliente_id = o.id;
  get diagnostics nv = row_count;
  update pagos set cliente_id = d.id where cliente_id = o.id;
  get diagnostics np = row_count;
  update devoluciones set cliente_id = d.id where cliente_id = o.id;
  get diagnostics nd = row_count;
  mov := jsonb_build_object('ventas', nv, 'pagos', np, 'devoluciones', nd);

  insert into clientes_eliminados (cliente_id, nombre, datos, accion, unido_a, unido_a_nombre, movidos, motivo)
  values (o.id, o.nombre, to_jsonb(o), 'UNIDO', d.id, d.nombre, mov, trim(p_motivo));
  delete from clientes where id = o.id;
  return mov;
end;
$$;
revoke execute on function tiendaariga.unir_clientes(bigint, bigint, text) from public, anon;
grant  execute on function tiendaariga.unir_clientes(bigint, bigint, text) to authenticated;

notify pgrst, 'reload schema';
