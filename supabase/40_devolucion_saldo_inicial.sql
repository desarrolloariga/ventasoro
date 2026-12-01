-- =====================================================================
--  Joyería ARIGA - Actualización 40: DEVOLUCIONES SOBRE SALDOS INICIALES
--  * Los pedidos de "SALDO INICIAL" no tienen productos ni salida de
--    inventario. Solo el ADMINISTRADOR puede registrarles una devolución
--    eligiendo el producto, la cantidad y el valor:
--      - la cantidad ENTRA al inventario de la tienda de la venta (si el
--        producto lleva inventario), aunque nunca haya salido;
--      - el valor reduce lo que debe el cliente en ese envío.
--    El valor total devuelto no puede pasar del saldo inicial del pedido.
--  * Se marcan con de_saldo_inicial = true; se eliminan igual que las demás
--    (Eliminar devolución revierte el inventario y la cuenta).
--
--  Ejecutar en Supabase > SQL Editor DESPUÉS de 39. Se puede repetir.
-- =====================================================================

alter table tiendaariga.devoluciones add column if not exists de_saldo_inicial boolean not null default false;

create or replace function tiendaariga.registrar_devolucion_saldo(p_clave text, p_fecha date, p_motivo text, p_lineas jsonb)
returns int
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare
  l jsonb; n int := 0;
  v_tienda text; v_pedido text; v_factura text; v_cliente bigint;
  v_saldo numeric; v_devuelto numeric; v_total numeric := 0;
  v_cant numeric; v_valor numeric; v_prod text;
begin
  if not es_admin() then
    raise exception 'Solo el administrador puede registrar devoluciones sobre saldos iniciales.';
  end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escriba el motivo de la devolución.'; end if;
  select max(tienda), max(pedido_id), max(factura), max(cliente_id), sum(coalesce(valor_total, 0))
    into v_tienda, v_pedido, v_factura, v_cliente, v_saldo
  from ventas
  where clave_pedido(envio, pedido_id) = trim(p_clave) and upper(trim(producto)) = 'SALDO INICIAL';
  if v_saldo is null then raise exception 'El pedido % no es un saldo inicial.', p_clave; end if;
  select coalesce(sum(valor), 0) into v_devuelto from devoluciones where trim(envio) = trim(p_clave) and de_saldo_inicial;

  for l in select * from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    v_cant  := round(coalesce(nullif(l->>'cantidad', '')::numeric, 0), 2);
    v_valor := round(coalesce(nullif(l->>'valor', '')::numeric, 0), 2);
    continue when v_cant <= 0 and v_valor <= 0;
    if v_cant < 0 or v_valor < 0 then raise exception 'Cantidad y valor no pueden ser negativos.'; end if;
    select nombre into v_prod from productos where upper(trim(nombre)) = upper(trim(l->>'producto')) limit 1;
    if v_prod is null then raise exception 'El producto % no existe en Maestros.', l->>'producto'; end if;
    v_total := v_total + v_valor;
    insert into devoluciones (tienda, pedido_id, fecha_devolucion, factura, envio, producto, valor, gramos, motivo,
                              cliente_id, de_saldo_inicial, creado_por)
    values (v_tienda, v_pedido, coalesce(p_fecha, (now() at time zone 'America/Guatemala')::date), v_factura, trim(p_clave),
            v_prod, v_valor, v_cant, trim(p_motivo), v_cliente, true, auth.uid());
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Indique el producto con su cantidad o valor.'; end if;
  if v_devuelto + v_total > v_saldo + 0.005 then
    raise exception 'El valor devuelto (Q %) pasa del saldo inicial: quedan Q % por devolver de Q %.',
      v_total, round(v_saldo - v_devuelto, 2), round(v_saldo, 2);
  end if;
  return n;
end;
$$;
revoke execute on function tiendaariga.registrar_devolucion_saldo(text, date, text, jsonb) from public, anon;
grant  execute on function tiendaariga.registrar_devolucion_saldo(text, date, text, jsonb) to authenticated;

-- Las devoluciones normales no cuentan las hechas sobre el saldo inicial
-- Registrar una devolución: p_lineas = [{"producto": "...", "cantidad": 2, "valor": 500}, ...]
create or replace function tiendaariga.registrar_devolucion(p_clave text, p_fecha date, p_motivo text, p_lineas jsonb)
returns int
language plpgsql
security definer
set search_path = tiendaariga
as $$
declare
  l jsonb; n int := 0;
  v_tienda text; v_pedido text; v_factura text; v_cliente bigint;
  v_cant numeric; v_valor numeric;
  vend_cant numeric; vend_valor numeric; dev_cant numeric; dev_valor numeric;
begin
  if not usuario_activo() or not puede_devolver(p_clave) then
    raise exception 'Solo el administrador, el dueño del cliente o quien registró la venta puede hacer devoluciones de este pedido.';
  end if;
  if coalesce(trim(p_motivo), '') = '' then
    raise exception 'Escriba el motivo de la devolución.';
  end if;
  select max(tienda), max(pedido_id), max(factura), max(cliente_id)
    into v_tienda, v_pedido, v_factura, v_cliente
  from ventas where clave_pedido(envio, pedido_id) = trim(p_clave);
  if v_pedido is null and v_tienda is null then
    raise exception 'No se encontró el pedido %.', p_clave;
  end if;

  for l in select * from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    v_cant  := round(coalesce(nullif(l->>'cantidad', '')::numeric, 0), 2);
    v_valor := round(coalesce(nullif(l->>'valor', '')::numeric, 0), 2);
    continue when v_cant <= 0 and v_valor <= 0;
    if v_cant < 0 or v_valor < 0 then raise exception 'Cantidad y valor no pueden ser negativos.'; end if;

    select coalesce(sum(cantidad), 0), coalesce(sum(valor_total), 0) into vend_cant, vend_valor
    from ventas where clave_pedido(envio, pedido_id) = trim(p_clave) and upper(trim(producto)) = upper(trim(l->>'producto'));
    select coalesce(sum(gramos), 0), coalesce(sum(valor), 0) into dev_cant, dev_valor
    from devoluciones where trim(envio) = trim(p_clave) and upper(trim(producto)) = upper(trim(l->>'producto'))
                        and not de_saldo_inicial;

    if vend_cant = 0 and vend_valor = 0 then
      raise exception 'El producto % no está en el pedido.', l->>'producto';
    end if;
    if v_cant > vend_cant - dev_cant + 0.005 then
      raise exception 'De % solo quedan % por devolver (vendido %, ya devuelto %).', l->>'producto', vend_cant - dev_cant, vend_cant, dev_cant;
    end if;
    if v_valor > vend_valor - dev_valor + 0.005 then
      raise exception 'De % solo quedan Q% por devolver.', l->>'producto', vend_valor - dev_valor;
    end if;

    insert into devoluciones (tienda, pedido_id, fecha_devolucion, factura, envio, producto, valor, gramos, motivo, cliente_id, creado_por)
    values (v_tienda, v_pedido, coalesce(p_fecha, (now() at time zone 'America/Guatemala')::date), v_factura, trim(p_clave),
            l->>'producto', v_valor, v_cant, trim(p_motivo), v_cliente, auth.uid());
    n := n + 1;
  end loop;
  if n = 0 then
    raise exception 'Indique la cantidad o el valor a devolver de al menos un producto.';
  end if;
  return n;
end;
$$;


notify pgrst, 'reload schema';
