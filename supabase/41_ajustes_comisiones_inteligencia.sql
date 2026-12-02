-- =====================================================================
--  Joyería ARIGA - Actualización 41: AJUSTES DE COMISIONES E INTELIGENCIA
--  * Plan por precio del gramo: cada renglón puede tener una ESCALA por lo
--    cobrado en ese renglón en el mes (ej. Distribuidor: 1 % de Q 0 a
--    Q 299,999 y 2 % desde Q 300,000).
--  * Comisión de supervisor:
--      - criterio MONTO (por lo cobrado por el equipo) o CUMPLIMIENTO (por %
--        de la meta general del equipo: ej. de 0 a 75 % gana 0.5 %, desde
--        75 % gana 1 %, sobre lo cobrado por el equipo). La meta general es
--        la del plan; si es 0, la suma de las metas de su equipo.
--      - BONO fijo (ej. Q 1,500) si TODO su equipo llega al 100 % de su meta.
--  * Tasa preferencial: precio mínimo por gramo por vendedor; lo pone el
--    administrador y lo ven el vendedor (Inteligencia y Venta).
--  * Inteligencia: filtro por jerarquía (equipo de una supervisora) y
--    ranking de las 5 vendedoras que más llevan.
--
--  Ejecutar en Supabase > SQL Editor DESPUÉS de 40. Se puede repetir.
-- =====================================================================

alter table tiendaariga.planes_comision add column if not exists bono numeric(14,2) not null default 0;
alter table tiendaariga.planes_comision add column if not exists criterio_sup text not null default 'MONTO';

-- Usuarios de un alcance: un usuario, o una supervisora con su equipo (Jerarquías)
create or replace function tiendaariga.usuarios_alcance(p_vendedor uuid, p_equipo uuid)
returns uuid[]
language sql stable
security definer
set search_path = tiendaariga
as $$
  select case
    when p_equipo is not null then array(select p_equipo union select id from perfiles where supervisor_id = p_equipo)
    when p_vendedor is not null then array[p_vendedor]
  end
$$;
grant execute on function tiendaariga.usuarios_alcance(uuid, uuid) to authenticated;

drop function if exists tiendaariga.guardar_plan_comision(text, date, numeric, jsonb, text);
create or replace function tiendaariga.guardar_plan_comision(p_vendedor text, p_desde date, p_meta numeric, p_tramos jsonb,
                                                            p_tipo text default 'CUMPLIMIENTO',
                                                            p_bono numeric default 0, p_criterio text default null)
returns tiendaariga.planes_comision
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare r planes_comision; v_tramos jsonb; t jsonb; v_tipo text := upper(coalesce(nullif(trim(p_tipo), ''), 'CUMPLIMIENTO'));
        v_crit text := upper(coalesce(nullif(trim(p_criterio), ''), 'MONTO'));
begin
  if not es_admin() then raise exception 'Solo el administrador configura los planes de comisión.'; end if;
  if v_tipo not in ('CUMPLIMIENTO', 'PRECIO_GRAMO', 'SUPERVISOR') then raise exception 'Tipo de comisión no válido: %', p_tipo; end if;
  if not exists (select 1 from vendedores where nombre = p_vendedor) then raise exception 'El vendedor % no existe.', p_vendedor; end if;
  if p_desde is null then raise exception 'Indique desde qué mes aplica el plan.'; end if;
  if coalesce(p_meta, 0) < 0 then raise exception 'La meta no puede ser negativa.'; end if;
  if coalesce(p_bono, 0) < 0 then raise exception 'El bono no puede ser negativo.'; end if;
  if v_crit not in ('MONTO', 'CUMPLIMIENTO') then raise exception 'Criterio de supervisor no válido: %', p_criterio; end if;
  if v_tipo = 'CUMPLIMIENTO' and coalesce(p_meta, 0) <= 0 then raise exception 'Escriba la meta mensual (sobre lo cobrado).'; end if;
  for t in select * from jsonb_array_elements(coalesce(p_tramos, '[]'::jsonb)) loop
    if (t->>'desde') is null or (t->>'pct') is null then raise exception 'Cada rango necesita su "desde" y su %% de comisión.'; end if;
    if (t->>'desde')::numeric < 0 then raise exception 'El inicio de un rango no puede ser negativo.'; end if;
    if (t->>'pct')::numeric < 0 or (t->>'pct')::numeric > 100 then raise exception 'El %% de comisión debe estar entre 0 y 100.'; end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('desde', d, 'pct', p, 'nombre', n, 'escala', e)) order by d), '[]'::jsonb) into v_tramos
  from (select distinct on ((x->>'desde')::numeric) (x->>'desde')::numeric as d, (x->>'pct')::numeric as p,
               nullif(upper(trim(x->>'nombre')), '') as n,
               (select jsonb_agg(jsonb_build_object('desde', (s->>'desde')::numeric, 'pct', (s->>'pct')::numeric) order by (s->>'desde')::numeric)
                  from jsonb_array_elements(case when jsonb_typeof(x->'escala') = 'array' then x->'escala' else '[]'::jsonb end) s
                 where (s->>'desde') is not null and (s->>'pct') is not null) as e
        from jsonb_array_elements(coalesce(p_tramos, '[]'::jsonb)) x
        order by (x->>'desde')::numeric) y;
  if jsonb_array_length(v_tramos) = 0 then raise exception 'Agregue al menos un rango.'; end if;
  insert into planes_comision (vendedor, desde, meta, tramos, tipo, clase, bono, criterio_sup, creado_por)
  values (p_vendedor, date_trunc('month', p_desde)::date, round(coalesce(p_meta, 0), 2), v_tramos, v_tipo,
          case when v_tipo = 'SUPERVISOR' then 'SUPERVISOR' else 'INDIVIDUAL' end,
          case when v_tipo = 'SUPERVISOR' then round(coalesce(p_bono, 0), 2) else 0 end, v_crit, auth.uid())
  on conflict (vendedor, desde, clase) do update set meta = excluded.meta, tramos = excluded.tramos, tipo = excluded.tipo,
                                              bono = excluded.bono, criterio_sup = excluded.criterio_sup,
                                              creado_por = excluded.creado_por, created_at = now()
  returning * into r;
  return r;
end;
$$;

drop function if exists tiendaariga.cuadre_tiendas(date, date, text);
drop function if exists tiendaariga.cuadre_calculo(date, date, text);
create function tiendaariga.cuadre_calculo(p_desde date, p_hasta date, p_tienda text default null)
returns table (mes date, dimension text, clave text,
               cartera numeric, inventario_gr numeric, ventas_gr numeric, ventas_q numeric,
               comision numeric, meta numeric,
               caja numeric, caja_entradas numeric, caja_salidas numeric,
               recaudo numeric, recaudo_efectivo numeric,
               comision_pct numeric, cumplimiento numeric, esquema text, precio_gramo numeric)
language plpgsql stable
security definer
set search_path = tiendaariga
as $$
#variable_conflict use_column
begin
  return query
  with meses as (
    select m::date as mes, (m + interval '1 month' - interval '1 day')::date as fin
    from generate_series(date_trunc('month', p_desde), date_trunc('month', p_hasta), interval '1 month') m
  ),
  filtro as (select upper(trim(p_tienda)) as kt),
  -- Ventas reales del periodo (sin saldos iniciales)
  vt as (
    select date_trunc('month', v.fecha_venta)::date as mes,
           upper(trim(coalesce(v.tienda, '(SIN TIENDA)'))) as kt,
           upper(trim(coalesce(v.vendedor, '(SIN VENDEDOR)'))) as kv,
           coalesce(v.valor_total, 0) as q,
           case when pr.unidad = 'GRAMOS' then coalesce(v.cantidad, 0) else 0 end as gr,
           case when pr.unidad = 'GRAMOS' then coalesce(v.valor_total, 0) else 0 end as qg,
           coalesce(cl.tipo_cliente, '') = 'MAYORISTA' as mayoreo
    from ventas v
    left join productos pr on upper(trim(pr.nombre)) = upper(trim(v.producto))
    left join clientes cl on cl.id = v.cliente_id
    where upper(trim(coalesce(v.producto, ''))) <> 'SALDO INICIAL'
      and v.fecha_venta between (select min(mes) from meses) and (select max(fin) from meses)
      and ((select kt from filtro) is null or upper(trim(v.tienda)) = (select kt from filtro))
  ),
  -- Cobrado del mes por vendedor (base de la comisión): abonos recibidos a envíos de sus ventas
  -- (si el envío no se encuentra, al vendedor dueño del cliente)
  cb as (
    select date_trunc('month', p.fecha_pago)::date as mes,
           coalesce((select upper(trim(v.vendedor)) from ventas v
                      where clave_pedido(v.envio, v.pedido_id) = trim(p.envio) and nullif(trim(v.vendedor), '') is not null
                        and (p.cliente_id is null or v.cliente_id is not distinct from p.cliente_id) limit 1),
                    (select upper(trim(coalesce(nullif(u.vendedor, ''), u.nombre))) from clientes c join perfiles u on u.id = c.creado_por
                      where c.id = p.cliente_id),
                    '(SIN VENDEDOR)') as kv,
           coalesce(p.valor_pagado, 0) as q,
           coalesce((select cl.tipo_cliente from clientes cl where cl.id = p.cliente_id), '') = 'MAYORISTA' as mayoreo,
           trim(p.envio) as k, p.cliente_id
    from pagos p
    where p.fecha_pago between (select min(mes) from meses) and (select max(fin) from meses)
      and ((select kt from filtro) is null
           or exists (select 1 from ventas v where clave_pedido(v.envio, v.pedido_id) = trim(p.envio)
                                               and upper(trim(v.tienda)) = (select kt from filtro)))
  ),
  vend as (select upper(trim(nombre)) as kv, comision_pct, meta_mensual, meta_grupal, activo,
                  upper(trim(nullif(supervisor, ''))) as ksup from vendedores),
  -- Esquemas de cada vendedor (puede tener varios)
  asign as (
    select upper(trim(ve.vendedor)) as kv, e.id as esq_id, e.nombre, e.tipo, e.tramos, e.pct_mayoreo
    from vendedor_esquemas ve join esquemas_comision e on e.id = ve.esquema_id and e.activo
  ),
  -- Plan individual vigente de cada vendedor en cada mes (el más reciente con desde <= mes)
  plan as (
    select distinct on (m.mes, upper(trim(p.vendedor))) m.mes, upper(trim(p.vendedor)) as kv, p.id, p.meta, p.tramos, p.tipo
    from meses m join planes_comision p on p.desde <= m.mes and p.tipo <> 'SUPERVISOR'
    order by m.mes, upper(trim(p.vendedor)), p.desde desc
  ),
  -- Comisión de supervisor: plan vigente y su equipo (Jerarquías de usuarios y supervisor en Maestros)
  plan_sup as (
    select distinct on (m.mes, upper(trim(p.vendedor))) m.mes, upper(trim(p.vendedor)) as kv, p.tramos,
           p.meta, coalesce(p.bono, 0) as bono, coalesce(p.criterio_sup, 'MONTO') as criterio
    from meses m join planes_comision p on p.desde <= m.mes and p.tipo = 'SUPERVISOR'
    order by m.mes, upper(trim(p.vendedor)), p.desde desc
  ),
  equipo as (
    select distinct upper(trim(coalesce(nullif(s.vendedor, ''), s.nombre))) as ksup,
                    upper(trim(coalesce(nullif(m.vendedor, ''), m.nombre))) as kv
    from perfiles m join perfiles s on s.id = m.supervisor_id
    union
    select upper(trim(supervisor)), upper(trim(nombre)) from vendedores where nullif(trim(supervisor), '') is not null
  ),
  -- Esquemas de cada mes: el plan individual reemplaza los esquemas individuales compartidos
  asign_m as (
    select pl.mes, pl.kv, -pl.id as esq_id,
           case when pl.tipo = 'PRECIO_GRAMO' then 'PLAN PRECIO POR GRAMO' else 'PLAN INDIVIDUAL' end::text as nombre,
           'INDIVIDUAL'::text as tipo, pl.tramos, null::numeric as pct_mayoreo, true as es_plan, pl.tipo as criterio
    from plan pl
    union all
    select m.mes, a.kv, a.esq_id, a.nombre, a.tipo, a.tramos, a.pct_mayoreo, false, 'CUMPLIMIENTO'::text
    from meses m cross join asign a
    where not (a.tipo = 'INDIVIDUAL' and exists (select 1 from plan pl where pl.mes = m.mes and pl.kv = a.kv))
  ),
  -- Precio por gramo de cada venta (envío): valor del oro / gramos de oro
  env_precio as (
    select clave_pedido(v.envio, v.pedido_id) as k, v.cliente_id,
           sum(case when pr.unidad = 'GRAMOS' then coalesce(v.valor_total, 0) end)
             / nullif(sum(case when pr.unidad = 'GRAMOS' then coalesce(v.cantidad, 0) end), 0) as precio
    from ventas v left join productos pr on upper(trim(pr.nombre)) = upper(trim(v.producto))
    group by 1, 2
  ),
  -- Plan por precio: cada abono paga el % del renglón (rango) en que cae el precio por gramo de SU venta
  pg_renglon as (
    select c.mes, c.kv, c.q, ep.precio,
           tr.nombre as renglon, tr.desde, tr.pct, tr.escala
    from cb c
    join plan pl on pl.mes = c.mes and pl.kv = c.kv and pl.tipo = 'PRECIO_GRAMO'
    left join lateral (select e.precio from env_precio e
                        where e.k = c.k and (c.cliente_id is null or e.cliente_id is not distinct from c.cliente_id)
                        order by e.precio desc nulls last limit 1) ep on true
    left join lateral (select coalesce(nullif(trim(t->>'nombre'), ''), 'Desde Q ' || to_char((t->>'desde')::numeric, 'FM999G999D00') || '/g') as nombre,
                              (t->>'desde')::numeric as desde, (t->>'pct')::numeric as pct,
                              case when jsonb_typeof(t->'escala') = 'array' and jsonb_array_length(t->'escala') > 0 then t->'escala' end as escala
                         from jsonb_array_elements(pl.tramos) t
                        where ep.precio is not null and (t->>'desde')::numeric <= ep.precio
                        order by (t->>'desde')::numeric desc limit 1) tr on true
  ),
  pg_rows0 as (
    select mes, kv, coalesce(renglon, 'Sin rango (sin oro o precio menor al primer rango)') as renglon,
           desde, coalesce(pct, 0) as pct_base, escala, sum(q) as cobrado
    from pg_renglon group by mes, kv, renglon, desde, pct, escala
  ),
  -- Si el renglón tiene escala (ej. Distribuidor: 1 % hasta Q 299,999 cobrados, 2 % desde Q 300,000), el % sale de lo cobrado en ese renglón
  pg_rows as (
    select r.mes, r.kv, r.renglon, r.desde, x.pct, r.cobrado, r.cobrado * x.pct / 100 as com
    from pg_rows0 r
    cross join lateral (select coalesce((select (e->>'pct')::numeric from jsonb_array_elements(r.escala) e
                                         where (e->>'desde')::numeric <= r.cobrado
                                         order by (e->>'desde')::numeric desc limit 1), r.pct_base) as pct) x
  ),
  -- Cartera: cada envío (por cliente) con lo abonado hasta el cierre de cada mes
  env as (
    select coalesce(nullif(trim(v.envio), ''), v.pedido_id) as k, v.cliente_id,
           min(v.fecha_venta) as f, upper(trim(coalesce(max(v.tienda), '(SIN TIENDA)'))) as kt,
           sum(coalesce(v.valor_total, 0)) as t
    from ventas v
    where coalesce(nullif(trim(v.envio), ''), v.pedido_id) is not null
    group by 1, 2
  ),
  abonos as (
    select trim(p.envio) as k, p.cliente_id, p.fecha_pago as f, coalesce(p.valor_pagado, 0) as t
    from pagos p where coalesce(trim(p.envio), '') <> ''
    union all
    select trim(d.envio), null, d.fecha_devolucion, coalesce(d.valor, 0)
    from devoluciones d where coalesce(trim(d.envio), '') <> ''
  ),
  cart as (
    select m.mes, e.kt,
           greatest(e.t - coalesce((select sum(a.t) from abonos a
                                    where a.k = e.k
                                      and (a.cliente_id is null or a.cliente_id is not distinct from e.cliente_id)
                                      and coalesce(a.f, e.f) <= m.fin), 0), 0) as saldo
    from meses m join env e on e.f <= m.fin
    where (select kt from filtro) is null or e.kt = (select kt from filtro)
  ),
  -- Inventario en gramos al cierre (misma regla que el saldo de inventario)
  items as (
    select upper(trim(x.tienda)) as kt, upper(trim(x.producto)) as kp, min(x.fecha) as f
    from (select g.tienda, g.producto, g.fecha from ingresos_inventario g
          union all select i.tienda, i.producto, i.fecha_inicio from inventario_items i) x
    where coalesce(trim(x.tienda), '') <> '' and coalesce(trim(x.producto), '') <> ''
    group by 1, 2
  ),
  inicio as (
    select it.kt, it.kp,
           coalesce((select max(ii.fecha_inicio) from inventario_items ii
                     where upper(trim(ii.tienda)) = it.kt and upper(trim(ii.producto)) = it.kp), it.f) as fi
    from items it
    join productos pr on upper(trim(pr.nombre)) = it.kp and pr.unidad = 'GRAMOS'
    where (select kt from filtro) is null or it.kt = (select kt from filtro)
  ),
  inv as (
    select m.mes, i.kt,
           coalesce((select sum(coalesce(g.entrada, 0) - coalesce(g.salida, 0)) from ingresos_inventario g
                     where upper(trim(g.tienda)) = i.kt and upper(trim(g.producto)) = i.kp and g.fecha <= m.fin), 0)
         - coalesce((select sum(coalesce(v.cantidad, 0)) from ventas v
                     where upper(trim(v.tienda)) = i.kt and upper(trim(v.producto)) = i.kp
                       and v.fecha_venta >= i.fi and v.fecha_venta <= m.fin), 0)
         - coalesce((select sum(coalesce(o.cantidad, 0)) from devoluciones_oficina o
                     where upper(trim(o.tienda)) = i.kt and upper(trim(o.producto)) = i.kp
                       and o.fecha_devolucion <= m.fin), 0) as gr
    from meses m cross join inicio i
  ),
  -- Recaudo: pagos recibidos en el mes; la tienda es la de la venta del envío pagado
  rec as (
    select date_trunc('month', p.fecha_pago)::date as mes,
           coalesce((select e.kt from env e where e.k = trim(p.envio)
                       and (p.cliente_id is null or e.cliente_id is not distinct from p.cliente_id) limit 1), '(SIN ENVÍO)') as kt,
           upper(trim(coalesce(nullif(p.metodo_pago, ''), '(SIN MÉTODO)'))) as km,
           coalesce(p.valor_pagado, 0) as t,
           coalesce(p.observaciones, '') like 'Venta en efectivo%' as de_venta_efectivo
    from pagos p
    where p.fecha_pago between (select min(mes) from meses) and (select max(fin) from meses)
  ),
  recf as (
    select * from rec where (select kt from filtro) is null or kt = (select kt from filtro)
  ),
  -- Caja menor: saldo al cierre y movimientos del mes, por usuario (con su tienda)
  cj as (
    select m.mes, u.id as uid, coalesce(u.nombre, u.usuario) as nombre,
           upper(trim(coalesce(u.tienda, '(SIN TIENDA)'))) as kt,
           coalesce(sum(case when c.tipo = 'ENTRADA' then c.valor else -c.valor end) filter (where c.fecha <= m.fin), 0) as saldo,
           coalesce(sum(c.valor) filter (where c.tipo = 'ENTRADA' and c.fecha between m.mes and m.fin), 0) as ent,
           coalesce(sum(c.valor) filter (where c.tipo = 'SALIDA'  and c.fecha between m.mes and m.fin), 0) as sal
    from meses m
    join caja_menor c on c.fecha <= m.fin
    join perfiles u on u.id = c.usuario_id
    where (select kt from filtro) is null or upper(trim(u.tienda)) = (select kt from filtro)
    group by m.mes, u.id
  ),
  por_tienda as (
    select c.mes, c.kt, sum(c.saldo) as cartera, 0::numeric as inv, 0::numeric as gr, 0::numeric as q, 0::numeric as com,
           0::numeric as caja, 0::numeric as ent, 0::numeric as sal, 0::numeric as rec, 0::numeric as rec_ef
      from cart c group by 1, 2
    union all
    select i.mes, i.kt, 0, sum(i.gr), 0, 0, 0, 0, 0, 0, 0, 0 from inv i group by 1, 2
    union all
    select x.mes, x.kt, 0, 0, sum(x.gr), sum(x.q), 0, 0, 0, 0, 0, 0
      from vt x group by 1, 2
    union all
    select j.mes, j.kt, 0, 0, 0, 0, 0, sum(j.saldo), sum(j.ent), sum(j.sal), 0, 0 from cj j group by 1, 2
    union all
    select r.mes, r.kt, 0, 0, 0, 0, 0, 0, 0, 0, sum(r.t), sum(r.t) filter (where r.de_venta_efectivo) from recf r group by 1, 2
  ),
  -- Por vendedor: ventas (para mostrar) y cobrado (base de la comisión)
  por_vendedor as (
    select z.mes, z.kv, sum(z.gr) as gr, sum(z.q) as q, sum(z.qg) as qg, sum(z.cq) as cq, sum(z.cqm) as cqm
    from (select x.mes, x.kv, x.gr, x.q, x.qg, 0::numeric as cq, 0::numeric as cqm from vt x
          union all
          select c.mes, c.kv, 0, 0, 0, c.q, case when c.mayoreo then c.q else 0 end from cb c) z
    group by 1, 2
  ),
  -- Vendedores del mes: los que vendieron y, sin filtro de tienda, los que tienen meta
  base as (
    select m.mes, ks.kv, coalesce(pv.gr, 0) as gr, coalesce(pv.q, 0) as q, coalesce(pv.cq, 0) as cq, coalesce(pv.cqm, 0) as qm,
           case when coalesce(pv.gr, 0) > 0 then pv.qg / pv.gr end as precio,
           coalesce(plm.meta, vd.meta_mensual, 0) as meta, coalesce(vd.meta_grupal, 0) as meta_grupal,
           coalesce(vd.comision_pct, 0) as pct_fijo, vd.ksup
    from meses m
    cross join lateral (
      select kv from por_vendedor where por_vendedor.mes = m.mes
      union
      select kv from vend where activo and (meta_mensual > 0 or meta_grupal > 0 or kv in (select kv from asign)
                                            or kv in (select pl.kv from plan pl where pl.mes = m.mes))
                                and (select kt from filtro) is null
      union   -- supervisores(as) con comisión de supervisor
      select ps.kv from plan_sup ps where ps.mes = m.mes
      union   -- supervisores(as) de quienes vendieron, aunque ellas no vendieran
      select v2.ksup from vend v2 join por_vendedor p2 on p2.kv = v2.kv and p2.mes = m.mes where v2.ksup is not null
    ) ks
    left join por_vendedor pv on pv.mes = m.mes and pv.kv = ks.kv
    left join vend vd on vd.kv = ks.kv
    left join plan plm on plm.mes = m.mes and plm.kv = ks.kv
  ),
  -- Grupo de cada persona: ella misma y quienes la tienen como supervisora
  grupo as (
    select b.mes, b.kv, sum(t.cq) as q, sum(t.qm) as qm, sum(t.meta) as meta
    from base b join base t on t.mes = b.mes and (t.kv = b.kv or t.ksup = b.kv)
    group by 1, 2
  ),
  -- Una fila por vendedor y esquema (sin esquemas: una fila con su % fijo)
  evalua as (
    select b.*, a.esq_id, a.nombre as esquema, a.tipo, a.tramos, coalesce(a.criterio, 'CUMPLIMIENTO') as criterio,
           case when a.es_plan then null else coalesce(a.pct_mayoreo, 0) end as pct_mayoreo,
           case when a.tipo = 'GRUPAL' then g.q  else b.cq end as q_eval,
           case when a.tipo = 'GRUPAL' then g.qm else b.qm end as qm_eval,
           case when a.tipo = 'GRUPAL' then (case when b.meta_grupal > 0 then b.meta_grupal else g.meta end) else b.meta end as meta_eval
    from base b
    left join asign_m a on a.kv = b.kv and a.mes = b.mes
    left join grupo g on g.mes = b.mes and g.kv = b.kv
  ),
  tramo as (
    select ev.*,
           case when ev.meta_eval > 0 then ev.q_eval / ev.meta_eval * 100 end as cumpl,
           case when ev.tipo is null then ev.pct_fijo
                when ev.criterio = 'PRECIO_GRAMO' then
                     coalesce((select sum(r.com) / nullif(sum(r.cobrado), 0) * 100 from pg_rows r
                               where r.mes = ev.mes and r.kv = ev.kv), 0)
                else coalesce((select (tr->>'pct')::numeric from jsonb_array_elements(ev.tramos) tr
                               where (tr->>'desde')::numeric <= coalesce(floor(ev.q_eval / nullif(ev.meta_eval, 0) * 100), 0)
                               order by (tr->>'desde')::numeric desc limit 1), 0) end as pct
    from evalua ev
  ),
  -- Comisión de supervisor: lo cobrado por su equipo en el mes x % del rango (por monto cobrado del equipo)
  -- Metas de cada miembro del equipo en el mes (plan individual por cumplimiento o meta de Maestros) y lo que cobró
  miembros as (
    select ps.mes, ps.kv as ksup, e.kv,
           coalesce((select pl.meta from plan pl where pl.mes = ps.mes and pl.kv = e.kv and pl.tipo = 'CUMPLIMIENTO'),
                    (select vd.meta_mensual from vend vd where vd.kv = e.kv), 0) as meta,
           coalesce((select pv.cq from por_vendedor pv where pv.mes = ps.mes and pv.kv = e.kv), 0) as cq
    from plan_sup ps join equipo e on e.ksup = ps.kv and e.kv <> ps.kv
  ),
  sup_com as (
    select x.*, x.cobrado_eq * x.pct / 100 as com_pct, x.cobrado_eq * x.pct / 100 + x.bono_ganado as com from (
      select s.*,
             coalesce((select (tr->>'pct')::numeric from jsonb_array_elements(s.tramos) tr
                       where (tr->>'desde')::numeric <= case when s.criterio = 'CUMPLIMIENTO' then coalesce(floor(s.cumpl_eq), 0) else s.cobrado_eq end
                       order by (tr->>'desde')::numeric desc limit 1), 0) as pct,
             case when s.bono > 0 and s.con_meta > 0 and s.al_100 = s.con_meta then s.bono else 0 end as bono_ganado
      from (select ps.mes, ps.kv, ps.tramos, ps.criterio, ps.bono,
                   coalesce((select sum(m.cq) from miembros m where m.mes = ps.mes and m.ksup = ps.kv), 0) as cobrado_eq,
                   case when ps.meta > 0 then ps.meta else (select sum(m.meta) from miembros m where m.mes = ps.mes and m.ksup = ps.kv) end as meta_eq,
                   (select count(*) from miembros m where m.mes = ps.mes and m.ksup = ps.kv and m.meta > 0) as con_meta,
                   (select count(*) from miembros m where m.mes = ps.mes and m.ksup = ps.kv and m.meta > 0 and m.cq >= m.meta) as al_100,
                   null::numeric as cumpl_eq
            from plan_sup ps) s0
      cross join lateral (select s0.mes, s0.kv, s0.tramos, s0.criterio, s0.bono, s0.cobrado_eq, s0.meta_eq, s0.con_meta, s0.al_100,
                                 case when s0.meta_eq > 0 then s0.cobrado_eq / s0.meta_eq * 100 end as cumpl_eq) s) x
  ),
  comis as (
    select t.*, case when t.tipo is null then t.cq * t.pct / 100
                     when t.criterio = 'PRECIO_GRAMO' then coalesce((select sum(r.com) from pg_rows r where r.mes = t.mes and r.kv = t.kv), 0)
                     else (t.q_eval - t.qm_eval) * t.pct / 100 + t.qm_eval * coalesce(t.pct_mayoreo, t.pct) / 100 end as com
    from tramo t
  )
  select t.mes, 'tienda'::text, t.kt,
         round(sum(t.cartera), 2), round(sum(t.inv), 2), round(sum(t.gr), 2), round(sum(t.q), 2),
         round(sum(t.com), 2), null::numeric,
         round(sum(t.caja), 2), round(sum(t.ent), 2), round(sum(t.sal), 2),
         round(sum(t.rec), 2), round(coalesce(sum(t.rec_ef), 0), 2),
         null::numeric, null::numeric, null::text, null::numeric
  from por_tienda t group by t.mes, t.kt
  union all
  -- Vendedores: ventas, meta individual y comisión total (suma de sus esquemas)
  --   sin esquema: cobrado x % fijo
  --   con esquema: (cobrado - cobrado a mayoristas) x % del tramo + cobrado a mayoristas x % de mayoreo
  --   esquema grupal: sobre lo cobrado y la meta de su grupo
  select c.mes, 'vendedor'::text, c.kv,
         null::numeric, null::numeric, round(max(c.gr), 2), round(max(c.q), 2),
         round(sum(c.com) + coalesce((select s.com from sup_com s where s.mes = c.mes and s.kv = c.kv), 0), 2), max(c.meta),
         null::numeric, null::numeric, null::numeric, round(max(c.cq), 2), null::numeric,
         case when count(*) = 1 and max(c.criterio) <> 'PRECIO_GRAMO'
                   and not exists (select 1 from sup_com s where s.mes = c.mes and s.kv = c.kv) then max(c.pct) end,
         round(case when count(*) = 1 then max(c.cumpl) when max(c.meta) > 0 then max(c.cq) / max(c.meta) * 100 end, 1),
         concat_ws(' + ', coalesce(string_agg(c.esquema, ' + ' order by c.tipo desc, c.esquema), case when max(c.pct) > 0 then 'FIJO' end),
                   (select 'SUPERVISOR' from sup_com s where s.mes = c.mes and s.kv = c.kv)),
         round(max(c.precio), 2)
  from comis c group by c.mes, c.kv
  union all
  -- Detalle de la comisión por esquema (ventas_q = cobrado evaluado por ese esquema; meta evaluada)
  select c.mes, 'comision'::text, c.kv,
         null::numeric, null::numeric, null::numeric, round(coalesce(c.q_eval, c.cq), 2),
         round(c.com, 2), case when c.tipo is null then null else c.meta_eval end,
         null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
         c.pct, case when c.criterio = 'PRECIO_GRAMO' then null else round(c.cumpl, 1) end,
         coalesce(c.esquema || case when c.tipo = 'GRUPAL' then ' (grupal)' else '' end, 'FIJO'),
         case when c.criterio = 'PRECIO_GRAMO' then round(c.precio, 2) end
  from comis c
  where (c.esquema is not null or c.pct > 0) and c.criterio <> 'PRECIO_GRAMO'
  union all
  -- Comisión de supervisor: sobre lo cobrado por su equipo (cumplimiento = de la meta del equipo)
  select s.mes, 'comision'::text, s.kv,
         null::numeric, null::numeric, null::numeric, round(s.cobrado_eq, 2),
         round(s.com_pct, 2), s.meta_eq,
         null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
         s.pct, round(s.cumpl_eq, 1), 'COMISIÓN DE SUPERVISOR (cobrado del equipo)', null::numeric
  from sup_com s
  union all
  -- Bono de supervisor: todo su equipo llegó al 100 % de su meta
  select s.mes, 'comision'::text, s.kv,
         null::numeric, null::numeric, null::numeric, null::numeric,
         round(s.bono_ganado, 2), null::numeric,
         null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
         null::numeric, null::numeric,
         format('BONO SUPERVISOR (%s de %s con su meta al 100%%)', s.al_100, s.con_meta), null::numeric
  from sup_com s where s.bono > 0
  union all
  -- Plan por precio: un renglón por rango (Mayoreo, Especial, Detalle...)
  select r.mes, 'comision'::text, r.kv,
         null::numeric, null::numeric, null::numeric, round(r.cobrado, 2),
         round(r.com, 2), null::numeric,
         null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
         r.pct, null::numeric, r.renglon, r.desde
  from pg_rows r
  union all
  -- Caja menor por usuario
  select j.mes, 'usuario'::text, j.nombre,
         null::numeric, null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
         round(j.saldo, 2), round(j.ent, 2), round(j.sal, 2), null::numeric, null::numeric,
         null::numeric, null::numeric, null::text, null::numeric
  from cj j
  union all
  -- Recaudo por método de pago
  select r.mes, 'metodo'::text, r.km,
         null::numeric, null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
         null::numeric, null::numeric, null::numeric,
         round(sum(r.t), 2), round(coalesce(sum(r.t) filter (where r.de_venta_efectivo), 0), 2),
         null::numeric, null::numeric, null::text, null::numeric
  from recf r group by r.mes, r.km
  order by 1, 2, 3;
end;
$$;

revoke execute on function tiendaariga.cuadre_calculo(date, date, text) from public, anon, authenticated;

-- Cuadre de tiendas (administrador), con la nueva columna
create function tiendaariga.cuadre_tiendas(p_desde date, p_hasta date, p_tienda text default null)
returns table (mes date, dimension text, clave text,
               cartera numeric, inventario_gr numeric, ventas_gr numeric, ventas_q numeric,
               comision numeric, meta numeric,
               caja numeric, caja_entradas numeric, caja_salidas numeric,
               recaudo numeric, recaudo_efectivo numeric,
               comision_pct numeric, cumplimiento numeric, esquema text, precio_gramo numeric)
language plpgsql stable
security definer
set search_path = tiendaariga
as $$
begin
  if not es_admin() then
    raise exception 'Solo el administrador puede ver el cuadre de tiendas.';
  end if;
  return query select * from cuadre_calculo(p_desde, p_hasta, p_tienda);
end;
$$;
revoke execute on function tiendaariga.cuadre_tiendas(date, date, text) from public, anon;
grant  execute on function tiendaariga.cuadre_tiendas(date, date, text) to authenticated;

-- Comisión mes a mes del usuario con sesión (con el precio por gramo)
drop function if exists tiendaariga.mis_comisiones(date, date);
create function tiendaariga.mis_comisiones(p_desde date, p_hasta date)
returns table (mes date, vendedor text, esquema text, meta numeric, ventas_q numeric, ventas_gr numeric,
               cumplimiento numeric, comision_pct numeric, comision numeric, detalle jsonb, cobrado numeric, precio_gramo numeric)
language plpgsql stable
security definer
set search_path = tiendaariga
as $$
#variable_conflict use_column
declare v_vend text := mi_vendedor();
begin
  if v_vend is null then
    return;   -- usuario sin vendedor vinculado
  end if;
  return query
  with c as (select * from cuadre_calculo(p_desde, p_hasta, null) x where x.clave = upper(trim(v_vend)))
  select v.mes, v_vend, v.esquema, v.meta, v.ventas_q, v.ventas_gr, v.cumplimiento, v.comision_pct, v.comision,
         coalesce((select jsonb_agg(jsonb_build_object('esquema', d.esquema, 'ventas', d.ventas_q, 'meta', d.meta,
                                                       'cumplimiento', d.cumplimiento, 'pct', d.comision_pct, 'comision', d.comision,
                                                       'precio', d.precio_gramo)
                                    order by d.comision_pct, d.esquema)
                   from c d where d.dimension = 'comision' and d.mes = v.mes), '[]'::jsonb),
         coalesce(v.recaudo, 0), v.precio_gramo
  from c v
  where v.dimension = 'vendedor'
  order by v.mes desc;
end;
$$;
revoke execute on function tiendaariga.mis_comisiones(date, date) from public, anon;
grant  execute on function tiendaariga.mis_comisiones(date, date) to authenticated;

-- Resumen del vendedor (Inteligencia), con el precio por gramo
create or replace function tiendaariga.mi_resumen(p_desde date default null, p_hasta date default null)
returns jsonb
language plpgsql stable
security definer
set search_path = tiendaariga
as $$
declare
  v_nombre text := mi_vendedor();
  kv text; d date; h date; r jsonb;
begin
  if not usuario_activo() then raise exception 'Usuario inactivo.'; end if;
  if v_nombre is null then
    return jsonb_build_object('vendedor', null);
  end if;
  kv := upper(trim(v_nombre));
  h := coalesce(p_hasta, (now() at time zone 'America/Guatemala')::date);
  d := coalesce(p_desde, (select min(fecha_venta) from ventas where upper(trim(vendedor)) = kv), h);

  with
  vt as (
    select v.*, coalesce(v.valor_total, 0) as q,
           case when pr.unidad = 'GRAMOS' and coalesce(pr.controla_inventario, true) then coalesce(v.cantidad, 0) else 0 end as gr
    from ventas v left join productos pr on upper(trim(pr.nombre)) = upper(trim(v.producto))
    where upper(trim(v.vendedor)) = kv
      and upper(trim(coalesce(v.producto, ''))) <> 'SALDO INICIAL'
      and v.fecha_venta between d and h
  ),
  -- Envíos de sus ventas (de cualquier fecha): a ellos se aplican los abonos
  mis_envios as (
    select distinct clave_pedido(v.envio, v.pedido_id) as k, v.cliente_id
    from ventas v where upper(trim(v.vendedor)) = kv
  ),
  cob as (
    select pg.*, coalesce(pg.observaciones, '') like 'Venta en efectivo%' as contado
    from pagos pg
    where pg.fecha_pago between d and h
      and exists (select 1 from mis_envios e where e.k = trim(pg.envio)
                                               and (pg.cliente_id is null or e.cliente_id is not distinct from pg.cliente_id))
  ),
  cc as (select * from cuadre_calculo(d, h, null) where clave = kv and dimension in ('vendedor', 'comision'))
  select jsonb_build_object(
    'vendedor', v_nombre, 'desde', d, 'hasta', h,
    'ventas_q',  (select coalesce(sum(q), 0) from vt),
    'ventas_gr', (select coalesce(sum(gr), 0) from vt),
    'pedidos',   (select count(distinct clave_pedido(envio, pedido_id)) from vt),
    'clientes',  (select count(distinct cliente_id) from vt),
    'cobrado',   (select coalesce(sum(valor_pagado), 0) from cob where not contado),
    'pagos',     (select count(*) from cob where not contado),
    'contado',   (select coalesce(sum(valor_pagado), 0) from cob where contado),
    'cobro_por_metodo', (select coalesce(jsonb_agg(m order by m.valor desc), '[]'::jsonb) from (
                           select upper(trim(coalesce(nullif(metodo_pago, ''), 'SIN MÉTODO'))) as metodo, count(*) as pagos, sum(valor_pagado) as valor
                           from cob where not contado group by 1) m),
    'comision',  (select coalesce(sum(comision), 0) from cc where dimension = 'vendedor'),
    'meta',      (select coalesce(sum(meta), 0) from cc where dimension = 'vendedor'),
    'cumplimiento', (select case when count(*) = 1 then max(cumplimiento) end from cc where dimension = 'vendedor'),
    'precio_gramo', (select case when sum(ventas_gr) > 0 then (select sum(x.qg) from (select coalesce(v.valor_total, 0) as qg from ventas v join productos pr on upper(trim(pr.nombre)) = upper(trim(v.producto)) and pr.unidad = 'GRAMOS' where upper(trim(v.vendedor)) = kv and v.fecha_venta between d and h) x) / sum(ventas_gr) end from cc where dimension = 'vendedor'),
    'detalle_comision', (select coalesce(jsonb_agg(jsonb_build_object(
                            'mes', mes, 'esquema', esquema, 'ventas_q', ventas_q, 'meta', meta,
                            'cumplimiento', cumplimiento, 'pct', comision_pct, 'comision', comision, 'precio', precio_gramo) order by mes, comision_pct, esquema), '[]'::jsonb)
                         from cc where dimension = 'comision'),
    'por_mes', (select coalesce(jsonb_agg(jsonb_build_object('mes', mes, 'ventas_q', ventas_q, 'ventas_gr', ventas_gr, 'comision', comision) order by mes), '[]'::jsonb)
                from cc where dimension = 'vendedor'),
    'caja', (select coalesce(sum(case when m.tipo = 'ENTRADA' then m.valor else -m.valor end), 0) from caja_menor m where m.usuario_id = auth.uid())
  ) into r;
  return r;
end;
$$;

revoke execute on function tiendaariga.mi_resumen(date, date) from public, anon;
grant  execute on function tiendaariga.mi_resumen(date, date) to authenticated;


-- ---------------------------------------------------------------------
-- Tasa preferencial: precio mínimo por gramo de cada vendedor
-- ---------------------------------------------------------------------
create table if not exists tiendaariga.tasas_preferenciales (
  vendedor        text primary key references tiendaariga.vendedores(nombre) on update cascade on delete cascade,
  precio_minimo   numeric(14,2) not null check (precio_minimo > 0),
  actualizado_por uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at      timestamptz not null default now()
);
alter table tiendaariga.tasas_preferenciales enable row level security;
grant select on tiendaariga.tasas_preferenciales to authenticated;
drop policy if exists "tasas_ver" on tiendaariga.tasas_preferenciales;
create policy "tasas_ver" on tiendaariga.tasas_preferenciales for select to authenticated using ((select tiendaariga.usuario_activo()));

create or replace function tiendaariga.guardar_tasa_preferencial(p_vendedor text, p_precio numeric)
returns void
language plpgsql
security definer
set search_path = tiendaariga
as $$
begin
  if not es_admin() then raise exception 'Solo el administrador pone la tasa preferencial.'; end if;
  if coalesce(p_precio, 0) <= 0 then
    delete from tasas_preferenciales where vendedor = p_vendedor;
  else
    insert into tasas_preferenciales (vendedor, precio_minimo, actualizado_por) values (p_vendedor, round(p_precio, 2), auth.uid())
    on conflict (vendedor) do update set precio_minimo = excluded.precio_minimo, actualizado_por = excluded.actualizado_por, updated_at = now();
  end if;
end;
$$;
revoke execute on function tiendaariga.guardar_tasa_preferencial(text, numeric) from public, anon;
grant  execute on function tiendaariga.guardar_tasa_preferencial(text, numeric) to authenticated;

-- ---------------------------------------------------------------------
-- Ranking de vendedoras (las que más llevan). Montos solo para admin y supervisores.
-- ---------------------------------------------------------------------
create or replace function tiendaariga.ranking_vendedores(p_desde date default null, p_hasta date default null,
                                                         p_orden text default 'ventas_q', p_limite int default 5)
returns table (posicion bigint, vendedor text, ventas_q numeric, ventas_gr numeric, cobrado numeric, es_mio boolean)
language plpgsql stable
security definer
set search_path = tiendaariga
as $$
declare v_ver boolean := es_admin() or es_supervisor(); v_mio text := upper(trim(coalesce(mi_vendedor(), '')));
begin
  if not usuario_activo() then raise exception 'Usuario inactivo.'; end if;
  return query
  with vt as (
    select upper(trim(v.vendedor)) as kv, sum(coalesce(v.valor_total, 0)) as q,
           sum(case when pr.unidad = 'GRAMOS' then coalesce(v.cantidad, 0) else 0 end) as gr
    from ventas v left join productos pr on upper(trim(pr.nombre)) = upper(trim(v.producto))
    where nullif(trim(v.vendedor), '') is not null and upper(trim(coalesce(v.producto, ''))) <> 'SALDO INICIAL'
      and (p_desde is null or v.fecha_venta >= p_desde) and (p_hasta is null or v.fecha_venta <= p_hasta)
    group by 1
  ),
  cb as (
    select (select upper(trim(v.vendedor)) from ventas v
             where clave_pedido(v.envio, v.pedido_id) = trim(p.envio) and nullif(trim(v.vendedor), '') is not null
               and (p.cliente_id is null or v.cliente_id is not distinct from p.cliente_id) limit 1) as kv,
           coalesce(p.valor_pagado, 0) as t
    from pagos p
    where (p_desde is null or p.fecha_pago >= p_desde) and (p_hasta is null or p.fecha_pago <= p_hasta)
  ),
  tot as (
    select k.kv, coalesce(vt.q, 0) as q, coalesce(vt.gr, 0) as gr, coalesce((select sum(t) from cb where cb.kv = k.kv), 0) as c
    from (select kv from vt union select kv from cb where kv is not null) k left join vt on vt.kv = k.kv
  ),
  rk as (
    select row_number() over (order by case p_orden when 'ventas_gr' then gr when 'cobrado' then c else q end desc, kv) as pos, tot.*
    from tot where case p_orden when 'ventas_gr' then gr when 'cobrado' then c else q end > 0
  )
  select rk.pos, coalesce((select vd.nombre from vendedores vd where upper(trim(vd.nombre)) = rk.kv), rk.kv),
         case when v_ver or rk.kv = v_mio then round(rk.q, 2) end,
         case when v_ver or rk.kv = v_mio then round(rk.gr, 2) end,
         case when v_ver or rk.kv = v_mio then round(rk.c, 2) end,
         rk.kv = v_mio
  from rk where rk.pos <= greatest(coalesce(p_limite, 5), 1) or rk.kv = v_mio
  order by rk.pos;
end;
$$;
revoke execute on function tiendaariga.ranking_vendedores(date, date, text, int) from public, anon;
grant  execute on function tiendaariga.ranking_vendedores(date, date, text, int) to authenticated;

-- ---------------------------------------------------------------------
-- Inteligencia con filtro por equipo (jerarquía)
-- ---------------------------------------------------------------------
drop function if exists tiendaariga.indicadores_comerciales(date, date, text, uuid);
drop function if exists tiendaariga.abonos_periodo(date, date, text, uuid);
drop function if exists tiendaariga.ventas_por_departamento(date, date, text, uuid);
create function tiendaariga.indicadores_comerciales(p_desde date default null, p_hasta date default null,
                                                    p_tienda text default null, p_vendedor uuid default null,
                                                    p_equipo uuid default null)
returns jsonb
language sql stable
set search_path = tiendaariga
as $$
  with vg as (   -- ventas de lo que se vende por gramo
    select v.fecha_venta,
           coalesce(nullif(upper(trim(p.tipo)),''), nullif(upper(trim(rtrim(trim(v.tipo), '.'))),''), 'SIN TIPO') as tipo,
           v.cantidad, v.valor_total
    from ventas v
    join productos p on upper(trim(p.nombre)) = upper(trim(v.producto))
    where p.unidad = 'GRAMOS'
      and upper(trim(v.producto)) <> 'SALDO INICIAL'
      and coalesce(v.cantidad, 0) > 0 and coalesce(v.valor_total, 0) > 0
      and (p_tienda is null or upper(trim(v.tienda)) = upper(trim(p_tienda)))
      and (usuarios_alcance(p_vendedor, p_equipo) is null or v.creado_por = any(usuarios_alcance(p_vendedor, p_equipo))
           or v.cliente_id in (select id from clientes where creado_por = any(usuarios_alcance(p_vendedor, p_equipo))))
  ),
  periodo as (
    select * from vg
    where (p_desde is null or fecha_venta >= p_desde) and (p_hasta is null or fecha_venta <= p_hasta)
  ),
  ultima_bodega as (
    select distinct on (cliente_id) cliente_id, tienda
    from ventas where cliente_id is not null
    order by cliente_id, fecha_venta desc nulls last, id desc
  ),
  cartera as (
    select cc.* from cartera_clientes cc
    where (p_tienda is null
           or cc.codigo in (select cliente_id from ultima_bodega where upper(trim(tienda)) = upper(trim(p_tienda))))
      and (usuarios_alcance(p_vendedor, p_equipo) is null or cc.vendedor_id = any(usuarios_alcance(p_vendedor, p_equipo)))
  )
  select jsonb_build_object(
    'cartera', (
      select jsonb_build_object(
        'por_cobrar',         coalesce(sum(saldo) filter (where saldo > 0.005), 0),
        'clientes_con_saldo', count(*) filter (where saldo > 0.005),
        'saldo_a_favor',      coalesce(-sum(saldo) filter (where saldo < -0.005), 0),
        'clientes',           count(*))
      from cartera),
    'gramos', (
      select coalesce(jsonb_agg(x order by x.tipo, x.tienda), '[]'::jsonb)
      from (select i.tienda, coalesce(nullif(upper(trim(i.tipo)),''), 'SIN TIPO') as tipo, sum(i.saldo) as gramos
            from inventario i
            where i.unidad = 'GRAMOS' and (p_tienda is null or i.kt = upper(trim(p_tienda)))
            group by 1, 2) x),
    'transito', (
      select coalesce(jsonb_agg(t), '[]'::jsonb) from gramos_en_transito(p_tienda) t),
    'promedio', (
      select jsonb_build_object(
        'gramos', coalesce(sum(cantidad), 0),
        'valor',  coalesce(sum(valor_total), 0),
        'por_tipo', coalesce((select jsonb_agg(y order by y.tipo)
                              from (select tipo, sum(cantidad) as gramos, sum(valor_total) as valor
                                    from periodo group by tipo) y), '[]'::jsonb))
      from periodo),
    'mensual', (
      select coalesce(jsonb_agg(m order by m.mes, m.tipo), '[]'::jsonb)
      from (select to_char(date_trunc('month', fecha_venta), 'YYYY-MM') as mes, tipo,
                   sum(cantidad) as gramos, sum(valor_total) as valor
            from vg
            where fecha_venta >= (date_trunc('month', (now() at time zone 'America/Guatemala')) - interval '11 months')::date
            group by 1, 2) m),
    'traslados_por_recibir', (
      select count(*) from traslados t
      where t.estado = 'ENVIADO'
        and (es_admin() or t.destino = tienda_usuario())
        and (p_tienda is null or upper(trim(t.destino)) = upper(trim(p_tienda)))),
    'usuarios_bodega', (
      select coalesce(jsonb_agg(coalesce(nombre, usuario) order by nombre), '[]'::jsonb)
      from perfiles where activo and p_tienda is not null and upper(trim(tienda)) = upper(trim(p_tienda)))
  )
$$;

create function tiendaariga.abonos_periodo(p_desde date default null, p_hasta date default null,
                                                     p_tienda text default null, p_vendedor uuid default null,
                                                     p_equipo uuid default null)
returns jsonb
language sql stable
set search_path = tiendaariga
as $$
  with p as (
    select pg.*, coalesce(pg.observaciones, '') like 'Venta en efectivo%' as contado
    from pagos pg
    where (p_desde is null or pg.fecha_pago >= p_desde) and (p_hasta is null or pg.fecha_pago <= p_hasta)
      and (usuarios_alcance(p_vendedor, p_equipo) is null or pg.creado_por = any(usuarios_alcance(p_vendedor, p_equipo))
           or pg.cliente_id in (select id from clientes where creado_por = any(usuarios_alcance(p_vendedor, p_equipo))))
      and (p_tienda is null or exists (select 1 from ventas v
                                       where clave_pedido(v.envio, v.pedido_id) = trim(pg.envio)
                                         and upper(trim(v.tienda)) = upper(trim(p_tienda))))
  )
  select jsonb_build_object(
    'total',    coalesce(sum(valor_pagado) filter (where not contado), 0),
    'pagos',    count(*) filter (where not contado),
    'clientes', count(distinct cliente_id) filter (where not contado),
    'contado',  coalesce(sum(valor_pagado) filter (where contado), 0),
    'por_metodo', coalesce((select jsonb_agg(m order by m.valor desc)
                            from (select upper(trim(coalesce(nullif(metodo_pago, ''), 'SIN MÉTODO'))) as metodo,
                                         count(*) as pagos, sum(valor_pagado) as valor
                                  from p where not contado group by 1) m), '[]'::jsonb))
  from p
$$;

create function tiendaariga.ventas_por_departamento(p_desde date default null, p_hasta date default null,
                                                              p_tienda text default null, p_vendedor uuid default null,
                                                              p_equipo uuid default null)
returns table (departamento text, ventas_q numeric, ventas_gr numeric, clientes bigint, pedidos bigint)
language sql stable
set search_path = tiendaariga
as $$
  with v as (
    select v.*, c.departamento as dep,
           case when pr.unidad = 'GRAMOS' then coalesce(v.cantidad, 0) else 0 end as gr
    from ventas v
    left join clientes c on c.id = v.cliente_id
    left join productos pr on upper(trim(pr.nombre)) = upper(trim(v.producto))
    where upper(trim(coalesce(v.producto, ''))) <> 'SALDO INICIAL'
      and (p_desde is null or v.fecha_venta >= p_desde) and (p_hasta is null or v.fecha_venta <= p_hasta)
      and (p_tienda is null or upper(trim(v.tienda)) = upper(trim(p_tienda)))
      and (usuarios_alcance(p_vendedor, p_equipo) is null or v.creado_por = any(usuarios_alcance(p_vendedor, p_equipo)) or v.cliente_id in (select id from clientes where creado_por = any(usuarios_alcance(p_vendedor, p_equipo))))
  ),
  n as (
    select v.*, translate(upper(trim(coalesce(dep, ''))), 'ÁÉÍÓÚÜÑ', 'AEIOUUN') as k from v
  )
  select case k when '' then 'SIN DEPARTAMENTO' when 'MAZATENANGO' then 'SUCHITEPEQUEZ' when 'COBAN' then 'ALTA VERAPAZ'
                when 'QUEZALTENANGO' then 'QUETZALTENANGO' when 'XELA' then 'QUETZALTENANGO' else k end,
         round(sum(coalesce(valor_total, 0)), 2), round(sum(gr), 2),
         count(distinct cliente_id), count(distinct clave_pedido(envio, pedido_id))
  from n group by 1
  order by 2 desc
$$;

revoke execute on function tiendaariga.indicadores_comerciales(date, date, text, uuid, uuid) from public, anon;
revoke execute on function tiendaariga.abonos_periodo(date, date, text, uuid, uuid)          from public, anon;
revoke execute on function tiendaariga.ventas_por_departamento(date, date, text, uuid, uuid) from public, anon;
grant  execute on function tiendaariga.indicadores_comerciales(date, date, text, uuid, uuid) to authenticated;
grant  execute on function tiendaariga.abonos_periodo(date, date, text, uuid, uuid)          to authenticated;
grant  execute on function tiendaariga.ventas_por_departamento(date, date, text, uuid, uuid) to authenticated;
revoke execute on function tiendaariga.guardar_plan_comision(text, date, numeric, jsonb, text, numeric, text) from public, anon;
grant  execute on function tiendaariga.guardar_plan_comision(text, date, numeric, jsonb, text, numeric, text) to authenticated;

notify pgrst, 'reload schema';
