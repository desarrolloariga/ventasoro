-- =====================================================================
--  Joyería ARIGA - Actualización 43: COBROS EN EFECTIVO CON APROBACIÓN
--  * Los cobros nuevos con método EFECTIVO que registra un vendedor en Pagos
--    entran a su caja menor SOLO cuando el administrador los aprueba
--    (módulo Aprobar efectivo o Verificación de pagos: aprobar = VALIDADO).
--    Si se rechazan, no entran a la caja.
--  * Los que registra un administrador entran directo.
--  * Los cobros que ya existían antes de este script no cambian.
--
--  Ejecutar en Supabase > SQL Editor DESPUÉS de 42. Se puede repetir.
-- =====================================================================

-- Los pagos nuevos requieren aprobación para entrar a la caja; los existentes no
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'tiendaariga' and table_name = 'pagos' and column_name = 'caja_aprobacion') then
    alter table tiendaariga.pagos add column caja_aprobacion boolean not null default false;
    alter table tiendaariga.pagos alter column caja_aprobacion set default true;
  end if;
end $$;

-- ¿El usuario es administrador?
create or replace function tiendaariga.es_admin_usuario(p_id uuid)
returns boolean
language sql stable
security definer
set search_path = tiendaariga
as $$
  select exists (select 1 from perfiles where id = p_id and rol = 'admin')
$$;

create or replace function tiendaariga.sincronizar_cobro_efectivo()
returns trigger
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare
  v_cliente text;
  v_concepto text;
begin
  if tg_op = 'DELETE' then
    delete from caja_menor where pago_id = old.id and origen = 'PAGO';
    return old;
  end if;

  -- Cobros nuevos registrados por vendedores: entran a la caja solo cuando el administrador los aprueba
  if not es_cobro_efectivo(new.metodo_pago, new.valor_pagado, new.creado_por, new.observaciones)
     or (new.caja_aprobacion and new.estado_verificacion <> 'VALIDADO' and not es_admin_usuario(new.creado_por)) then
    delete from caja_menor where pago_id = new.id and origen = 'PAGO';
    return new;
  end if;

  select nombre into v_cliente from clientes where id = new.cliente_id;
  v_concepto := concat_ws(' · ', 'Cobro en efectivo', v_cliente, 'envío ' || nullif(trim(new.envio), ''),
                          'boleta ' || nullif(trim(new.boleta), ''));
  update caja_menor
     set fecha = coalesce(new.fecha_pago, fecha), usuario_id = new.creado_por, valor = new.valor_pagado, concepto = v_concepto
   where pago_id = new.id and origen = 'PAGO';
  if not found then
    insert into caja_menor (fecha, usuario_id, tipo, origen, valor, concepto, pago_id, creado_por)
    values (coalesce(new.fecha_pago, (now() at time zone 'America/Guatemala')::date), new.creado_por, 'ENTRADA', 'PAGO',
            new.valor_pagado, v_concepto, new.id, new.creado_por);
  end if;
  return new;
end;
$$;
revoke execute on function tiendaariga.sincronizar_cobro_efectivo() from public, anon, authenticated;

-- También se revisa cuando cambia la verificación (aprobar / rechazar)
drop trigger if exists pagos_cobro_efectivo on tiendaariga.pagos;
create trigger pagos_cobro_efectivo
  after insert or update of metodo_pago, valor_pagado, fecha_pago, creado_por, observaciones, envio, boleta, cliente_id,
                            estado_verificacion, caja_aprobacion
  on tiendaariga.pagos
  for each row execute function tiendaariga.sincronizar_cobro_efectivo();

-- Pagos recibidos: con la marca de aprobación de caja (al final)
create or replace view tiendaariga.pagos_detalle
with (security_invoker = true) as
select p.id, p.fecha_pago, p.cliente_id,
       coalesce(c.nombre, (select v.cliente from tiendaariga.ventas v
                           where v.envio = p.envio limit 1)) as cliente,
       p.envio, p.metodo_pago, p.valor_pagado, p.boleta, p.vendedor, p.observaciones,
       coalesce(u.nombre, u.email) as registrado_por, p.created_at,
       p.creado_por, p.recibo, p.comprobante, p.estado_verificacion,
       coalesce(vp.nombre, vp.usuario) as verificado_por_nombre, p.verificado_en, p.nota_verificacion,
       p.caja_aprobacion
from tiendaariga.pagos p
left join tiendaariga.clientes c on c.id = p.cliente_id
left join tiendaariga.perfiles u on u.id = p.creado_por
left join tiendaariga.perfiles vp on vp.id = p.verificado_por;

notify pgrst, 'reload schema';
