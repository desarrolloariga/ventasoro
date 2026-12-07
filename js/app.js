// =====================================================================
//  Joyería ARIGA - Lógica de la aplicación (equivalente a Index.html +
//  Código.gs de Apps Script, usando Supabase como base de datos).
// =====================================================================
const CFG = window.ARIGA_CONFIG;
const sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
    db: { schema: CFG.SCHEMA },
});

let dropdownData = { tipos: [], productos: [] };
let createClientModal, referenciaModal, asignarClienteModal, passwordModal;
let fullHistoryData = [], fullCarteraDetalleData = [], fullInventoryData = [];
let fullClientesData = [], datosFilas = [], cargasFilas = [];
let fullSaldosData = [], estadoCuentaFilas = [], recibidosFilas = [];
let referencias = [], movimientosFilas = [], perfiles = [];
let perfil = null;          // perfil del usuario con sesión (rol, activo)
let usuarioActual;          // id del usuario mostrado (evita recargas repetidas)
let datosIniciados = false;

const esAdmin = () => perfil?.rol === 'admin';
const esSupervisor = () => perfil?.rol === 'supervisor';
// Ve información de otros vendedores: el admin (todos) y el supervisor (su equipo)
const veEquipo = () => esAdmin() || esSupervisor();
// Consecutivo interno de los clientes del vendedor (id -> 1, 2, 3...)
let consecutivos = {};
const cod = id => (id === null || id === undefined || id === '') ? '' : (veEquipo() ? id : (consecutivos[id] ?? id));
const coincideCodigo = (id, q) => !!q && (String(id) === q || String(cod(id)) === q);
async function cargarConsecutivos() {
    if (veEquipo()) return;
    const filas = await fetchAll(() => sb.from('clientes').select('id,consecutivo'));
    consecutivos = Object.fromEntries(filas.filter(c => c.consecutivo != null).map(c => [c.id, c.consecutivo]));
}
const recordarConsecutivo = c => { if (c?.consecutivo != null) consecutivos[c.id] = c.consecutivo; };
// Ordena por el código de cliente que ve el usuario, de menor a mayor (sin código al final).
// Es estable: dentro del mismo cliente se conserva el orden previo (p. ej. fecha).
const sinCodigo = v => v === null || v === undefined || v === '';
const ordenarPorCodigo = (filas, campo) => filas.sort((a, b) =>
    (sinCodigo(a[campo]) - sinCodigo(b[campo])) || (Number(cod(a[campo])) - Number(cod(b[campo]))) || 0);
// Se entra con un usuario ("maria"); Supabase Auth lo guarda como maria@ariga.local
const DOMINIO_USUARIOS = 'ariga.local';
const aEmail = u => { u = u.trim().toLowerCase(); return u.includes('@') ? u : `${u}@${DOMINIO_USUARIOS}`; };
const aUsuario = email => String(email ?? '').endsWith('@' + DOMINIO_USUARIOS) ? email.split('@')[0] : email;

// ---------------------------------------------------------------- utilidades
const $ = id => document.getElementById(id);
const showSpinner = () => $('spinner').classList.remove('d-none');
const hideSpinner = () => $('spinner').classList.add('d-none');

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
const fmt = v => num(v).toLocaleString('es-GT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtQ = v => 'Q ' + fmt(v);
const fmtFecha = f => { if (!f) return ''; const [y, m, d] = String(f).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const hoyISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: CFG.ZONA_HORARIA }).format(new Date());
const inicioMesISO = () => hoyISO().slice(0, 8) + '01';
const norm = v => String(v ?? '').trim().toLowerCase();
const unico = r => Array.isArray(r) ? r[0] : r;   // RPC que devuelve un registro

const showAlert = (m, t = 'info') => {
    $('alert-container').innerHTML =
        `<div class="alert alert-${t} alert-dismissible fade show">${esc(m)}<button class="btn-close" data-bs-dismiss="alert"></button></div>`;
    $('alert-container').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
};

// Las listas con data-crear="<maestro>" terminan con la opción "+ Crear nuevo…"
const OPCION_CREAR = '__crear__';
const opcionCrear = crear => crear ? `<option value="${OPCION_CREAR}">+ Crear nuevo…</option>` : '';

const populateDropdown = (id, opts, placeholder) => {
    const s = $(id);
    if (!s) return;
    s.innerHTML = `<option value="">${esc(placeholder)}</option>` +
        opts.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('') + opcionCrear(s.dataset.crear);
};

// Ejecuta una operación con spinner y manejo de errores centralizado
async function run(fn) {
    showSpinner();
    try {
        return await fn();
    } catch (err) {
        console.error(err);
        showAlert(err.message || String(err), 'danger');
    } finally {
        hideSpinner();
    }
}

// Lanza el error de Supabase o devuelve los datos
function ok({ data, error }) {
    if (error) throw new Error(error.message);
    return data;
}

// Supabase entrega máximo 1000 filas por consulta: se pagina hasta traer todo
async function fetchAll(buildQuery, pageSize = 1000) {
    const out = [];
    for (let from = 0; ; from += pageSize) {
        const data = ok(await buildQuery().range(from, from + pageSize - 1));
        out.push(...data);
        if (data.length < pageSize) break;
    }
    return out;
}

// ---------------------------------------------------------------- inicio y sesión
document.addEventListener('DOMContentLoaded', () => {
    createClientModal = new bootstrap.Modal($('createClientModal'));
    referenciaModal = new bootstrap.Modal($('referenciaModal'));
    crearModal = new bootstrap.Modal($('crearModal'));
    asignarClienteModal = new bootstrap.Modal($('asignarClienteModal'));
    passwordModal = new bootstrap.Modal($('passwordModal'));

    $('loginForm').addEventListener('submit', handleLogin);
    $('olvidoButton').addEventListener('click', recuperarPassword);
    $('logoutButton').addEventListener('click', salir);
    $('sinAccesoSalir').addEventListener('click', salir);
    $('cambiarPasswordButton').addEventListener('click', () => abrirCambioPassword());
    $('passwordForm').addEventListener('submit', guardarPassword);
    $('passwordModal').addEventListener('shown.bs.modal', () => $('nuevaPassword').focus());
    registrarEventos();

    // INITIAL_SESSION, SIGNED_IN, SIGNED_OUT, PASSWORD_RECOVERY...
    sb.auth.onAuthStateChange((evento, session) => {
        if (evento === 'PASSWORD_RECOVERY') abrirCambioPassword();
        // Fuera del callback: supabase-js no admite llamadas a la API dentro de él
        setTimeout(() => mostrarVista(session), 0);
    });
});

async function mostrarVista(session) {
    const uid = session?.user?.id ?? null;
    if (uid === usuarioActual) return;
    usuarioActual = uid;
    const ver = (id, si) => $(id).classList.toggle('d-none', !si);

    if (!uid) {
        perfil = null;
        ver('loginView', true); ver('sinAccesoView', false); ver('appView', false);
        $('userBox').classList.add('d-none'); $('userBox').classList.remove('d-flex');
        return;
    }
    const { data, error } = await sb.from('perfiles').select('*').eq('id', uid).maybeSingle();
    if (error) console.warn('perfiles', error.message);
    perfil = data;
    $('userBox').classList.add('d-flex'); $('userBox').classList.remove('d-none');
    $('userNombre').textContent = perfil?.nombre || aUsuario(session.user.email);
    $('userIniciales').textContent = iniciales($('userNombre').textContent);
    $('userRol').textContent = perfil ? (ROLES[perfil.rol] || 'Vendedor') : '';
    mostrarTiendaUsuario();
    ver('loginView', false);

    if (!perfil?.activo) {
        $('sinAccesoEmail').textContent = aUsuario(session.user.email);
        ver('sinAccesoView', true); ver('appView', false);
        if (error) showAlert('La base de datos no está actualizada. Ejecute supabase/01_esquema.sql en Supabase.', 'warning');
        return;
    }
    ver('sinAccesoView', false); ver('appView', true);
    document.querySelectorAll('.solo-admin').forEach(e => e.classList.toggle('d-none', !esAdmin()));
    document.querySelectorAll('.solo-vendedor').forEach(e => e.classList.toggle('d-none', esAdmin()));
    document.querySelectorAll('.solo-equipo').forEach(e => e.classList.toggle('d-none', !veEquipo()));
    if (!datosIniciados) { datosIniciados = true; cargarDatosIniciales(); }
    actualizarBadgeVerificacion().catch(() => {});
}

async function handleLogin(e) {
    e.preventDefault();
    mensajeLogin('');
    showSpinner();
    const { error } = await sb.auth.signInWithPassword({
        email: aEmail($('loginEmail').value),
        password: $('loginPassword').value,
    });
    hideSpinner();
    if (error) mensajeLogin(/invalid/i.test(error.message) ? 'Usuario o contraseña incorrectos.' : 'No se pudo iniciar sesión: ' + error.message, 'danger');
}

function mensajeLogin(texto, tipo = 'info') {
    const m = $('loginMensaje');
    m.className = `alert alert-${tipo} py-2` + (texto ? '' : ' d-none');
    m.textContent = texto;
}

async function recuperarPassword() {
    const email = $('loginEmail').value.trim();
    // Los usuarios sin correo real no pueden recibir el enlace: el admin les cambia la contraseña
    if (!email.includes('@')) { mensajeLogin('Pida al administrador que le asigne una contraseña nueva (pestaña Usuarios).', 'info'); return; }
    showSpinner();
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    hideSpinner();
    mensajeLogin(error ? 'No se pudo enviar el correo: ' + error.message
        : 'Si el correo está registrado, le llegará un enlace para crear una contraseña nueva.', error ? 'danger' : 'success');
}

// perfilId: cambiar la contraseña de otro usuario (solo administradores); sin él, la propia
let passwordObjetivo = null;
function abrirCambioPassword(perfilId = null, nombre = '') {
    passwordObjetivo = perfilId;
    $('passwordForm').reset();
    $('passwordTitulo').textContent = perfilId ? `Contraseña de ${nombre}` : 'Cambiar mi contraseña';
    passwordModal.show();
}

function guardarPassword(e) {
    e.preventDefault();
    const nueva = $('nuevaPassword').value;
    run(async () => {
        if (passwordObjetivo) ok(await sb.rpc('admin_cambiar_password', { p_perfil: passwordObjetivo, p_password: nueva }));
        else ok(await sb.auth.updateUser({ password: nueva }));
        passwordModal.hide();
        showAlert('Contraseña actualizada', 'success');
    });
}

async function salir() {
    await sb.auth.signOut();
    location.reload();  // limpia todo lo cargado del usuario anterior
}

function cargarDatosIniciales() {
    run(async () => {
        await Promise.all([cargarMaestros(), veEquipo() ? cargarPerfiles() : null, cargarConsecutivos()]);
        $('cargaFecha').value = hoyISO();
        $('fechaPago').value = hoyISO();
        $('recDesde').value = inicioMesISO();
        $('recHasta').value = hoyISO();
        $('trasladoFecha').value = hoyISO();
        actualizarBadgeTraslados();
        actualizarBadgeCaja();
        iniciarRangosVivo();
    });
}

async function cargarPerfiles() {
    perfiles = ok(await sb.from('perfiles').select('*').order('nombre'));
}
const nombreUsuario = id => { const u = perfiles.find(p => p.id === id); return u ? (u.nombre || u.email) : ''; };

// "Maria Lopez" -> "ML"
const iniciales = nombre => String(nombre || '').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase();

// ---------------------------------------------------------------- armazón: menú lateral y cabecera
function abrirSeccion(idPestana) {
    bootstrap.Tab.getOrCreateInstance($(idPestana)).show();
}

function registrarArmazon() {
    // Cabecera: migaja y título de la sección abierta
    $('menuPrincipal').addEventListener('shown.bs.tab', e => {
        $('cabeceraMigaja').textContent = e.target.dataset.migaja || '';
        $('cabeceraTitulo').textContent = e.target.dataset.titulo || e.target.textContent.trim();
        document.querySelectorAll('.barra-movil [data-ir]').forEach(b => b.classList.toggle('activo', b.dataset.ir === e.target.id));
        $('appView').classList.remove('menu-abierto');
        window.scrollTo({ top: 0, behavior: 'instant' });
    });
    // Accesos directos (barra inferior en móvil y botón "Nueva venta")
    document.querySelectorAll('[data-ir]').forEach(b => b.addEventListener('click', () => {
        if (b.id === 'accionNuevaVenta' && $('envioOriginal').value) resetForm();
        abrirSeccion(b.dataset.ir);
    }));
    // Cajón del menú en móvil
    $('abrirMenu').addEventListener('click', () => $('appView').classList.add('menu-abierto'));
    $('cerrarMenu').addEventListener('click', () => $('appView').classList.remove('menu-abierto'));
    $('menuVelo').addEventListener('click', () => $('appView').classList.remove('menu-abierto'));
    document.querySelector('.barra-movil [data-ir="registro-tab"]').classList.add('activo');

    // Grupos del menú: el rótulo los contrae o despliega (se recuerda en este navegador)
    const CLAVE_GRUPOS = 'ariga.menuContraido';
    let contraidos = [];
    try { contraidos = JSON.parse(localStorage.getItem(CLAVE_GRUPOS)) || []; } catch { contraidos = []; }
    document.querySelectorAll('.menu-rotulo').forEach(b => {
        const grupo = b.closest('.menu-grupo');
        const contraer = c => { grupo.classList.toggle('contraido', c); b.setAttribute('aria-expanded', String(!c)); };
        contraer(contraidos.includes(b.dataset.grupo));
        b.addEventListener('click', () => {
            contraer(!grupo.classList.contains('contraido'));
            const lista = [...document.querySelectorAll('.menu-grupo.contraido .menu-rotulo')].map(x => x.dataset.grupo);
            try { localStorage.setItem(CLAVE_GRUPOS, JSON.stringify(lista)); } catch { /* sin almacenamiento */ }
        });
    });
}

function registrarEventos() {
    registrarArmazon();

    // "+ Crear nuevo…" en cualquier lista: recuerda el valor previo y abre el formulario
    document.addEventListener('focusin', e => {
        if (e.target.tagName === 'SELECT' && e.target.dataset.crear) e.target.dataset.previo = e.target.value;
    });
    document.addEventListener('change', e => {
        const sel = e.target;
        if (sel.tagName !== 'SELECT' || !sel.dataset.crear) return;
        if (sel.value !== OPCION_CREAR) { sel.dataset.previo = sel.value; return; }
        sel.value = sel.dataset.previo ?? '';
        abrirCrear(sel.dataset.crear, sel);
    });
    $('crearForm').addEventListener('submit', guardarCrear);
    $('crearModal').addEventListener('shown.bs.modal', () => $('crearNombre').focus());

    // Buscadores de clientes (código, nombre o DPI)
    crearBuscadorCliente('clientDPI', ponerClienteEnVenta, {
        alNoEncontrar: q => {
            if (confirm('Cliente no encontrado. ¿Desea crearlo?'))
                abrirModalCliente(/^\d[\d-]*$/.test(q) ? { dpi: q } : { nombre: q }, 'venta');
        },
    });
    crearBuscadorCliente('pagoCliente', seleccionarClientePago);
    crearBuscadorCliente('ecCliente', c => cargarEstadoCuenta(c.id), { filtrar: clienteEnFiltroCartera });
    crearBuscadorCliente('asignarCliente', asignarClienteAPago);

    // Venta
    $('newClientSaleButton').addEventListener('click', () => abrirModalCliente({}, 'venta'));
    registrarListaClientes();
    $('saveClientButton').addEventListener('click', saveNewClient);
    $('addProductButton').addEventListener('click', () => addProductLine());
    $('saleForm').addEventListener('submit', handleFormSubmit);
    $('productLines').addEventListener('input', updateLineTotal);

    $('productLines').addEventListener('click', e => {
        if (e.target.classList.contains('delete-row')) { e.target.closest('tr').remove(); updateSubtotal(); }
    });

    // Inteligencia comercial
    $('inteligencia-tab').addEventListener('shown.bs.tab', loadInteligencia);
    $('intPeriodo').addEventListener('change', () => {
        $('intRango').classList.toggle('d-none', $('intPeriodo').value !== 'rango');
        if ($('intPeriodo').value !== 'rango') loadInteligencia();
    });
    ['intDesde', 'intHasta'].forEach(id => $(id).addEventListener('change', loadInteligencia));
    $('intActualizar').addEventListener('click', loadInteligencia);
    $('intBodega').addEventListener('change', loadInteligencia);
    $('intVendedor').addEventListener('change', loadInteligencia);
    $('exportGramosButton').addEventListener('click', exportGramos);

    // Búsqueda de pedidos
    $('searchEnvioButton').addEventListener('click', () => buscarPedidos());
    $('busqueda-tab').addEventListener('shown.bs.tab', () => buscarPedidos());
    $('searchEnvioInput').addEventListener('keydown', e => { if (e.key === 'Enter') buscarPedidos(); });
    $('searchPedidoCampo').addEventListener('change', () => { if ($('searchEnvioInput').value.trim()) buscarPedidos(); });
    $('pedidosTableBody').addEventListener('click', e => {
        const b = e.target.closest('.abrir-pedido');
        if (b) abrirPedido(b.dataset.clave);
    });
    $('deleteOrderButton').addEventListener('click', deleteOrder);
    $('newSaleButton').addEventListener('click', resetForm);

    // Pagos
    $('paymentForm').addEventListener('submit', handlePaymentSubmit);
    $('pagoEnviosBody').addEventListener('input', e => { if (e.target.classList.contains('abono-envio')) mostrarNuevoSaldo(); });
    $('pagoEnviosBody').addEventListener('click', e => {
        const b = e.target.closest('.abono-todo');
        if (!b) return;
        const inp = b.closest('tr').querySelector('.abono-envio');
        inp.value = num(inp.dataset.saldo) > 0 ? num(inp.dataset.saldo).toFixed(2) : '';
        mostrarNuevoSaldo();
    });
    $('pagoRepartirBoton').addEventListener('click', repartirPago);
    moverPagoModal = new bootstrap.Modal($('moverPagoModal'));
    $('pagoHistorialBody').addEventListener('click', e => {
        const b = e.target.closest('.mover-pago'); if (b) abrirMoverPago(Number(b.dataset.id));
        const c = e.target.closest('.ver-comprobante'); if (c) verComprobanteEnPestana(c.dataset.ruta);
    });
    $('moverPagoEnvio').addEventListener('change', sugerirValorMover);
    $('moverPagoGuardar').addEventListener('click', guardarMoverPago);
    $('pagoVerPagados').addEventListener('change', renderEnviosPago);
    $('pills-recibidos-tab').addEventListener('shown.bs.tab', loadRecibidos);
    ['recDesde', 'recHasta', 'recSinCliente'].forEach(id => $(id).addEventListener('change', loadRecibidos));
    $('recBuscarButton').addEventListener('click', loadRecibidos);
    ['recMetodo', 'recUsuario', 'recCliente'].forEach(id => $(id).addEventListener('input', renderRecibidos));
    $('exportRecibidosButton').addEventListener('click', exportRecibidos);
    $('recibidosTableBody').addEventListener('click', e => {
        const b = e.target.closest('.asignar-pago');
        if (b) abrirAsignarCliente(Number(b.dataset.id));
    });

    // Histórico
    $('historico-tab').addEventListener('shown.bs.tab', () => { if (esAdmin()) cargarHistorialAdmin(); else { loadHistoryData(); cargarMisComisiones(); } });
    $('misComActualizar').addEventListener('click', cargarMisComisiones);
    construirHistorialAdmin();
    construirReportes();
    ['filterCliente', 'filterTienda', 'filterTipo', 'filterProducto'].forEach(id => $(id).addEventListener('input', filterHistory));

    // Cartera
    // Saldos y Por envío usan los mismos datos (se recargan al abrir Cartera o cambiar de sección)
    $('cartera-tab').addEventListener('shown.bs.tab', loadCartera);
    $('pills-saldoscli-tab').addEventListener('shown.bs.tab', loadCartera);
    $('pills-detalle-tab').addEventListener('shown.bs.tab', loadCartera);
    ['carBodega', 'carVendedor'].forEach(id => $(id).addEventListener('change', aplicarFiltrosCartera));
    ['filterSaldos', 'saldosSoloDeudores'].forEach(id => $(id).addEventListener('input', filterSaldos));
    $('saldosTableBody').addEventListener('click', e => {
        const tr = e.target.closest('tr[data-codigo]');
        if (tr) verEstadoCuenta(Number(tr.dataset.codigo));
    });
    ['filterCarteraDetalleCliente', 'filterCarteraDetalleEnvio'].forEach(id => $(id).addEventListener('input', filterCarteraDetalle));

    // Inventario: cada sub-sección se recarga al abrirla
    const subInventario = { 'pills-saldos-tab': loadInventoryData, 'pills-carga-tab': loadCargas,
        'pills-referencias-tab': loadReferencias, 'pills-movimientos-tab': loadMovimientos,
        'pills-traslados-tab': loadTraslados };
    $('inventario-tab').addEventListener('shown.bs.tab', () =>
        subInventario[document.querySelector('#inventario .nav-pills .active').id]());
    Object.entries(subInventario).forEach(([id, fn]) => $(id).addEventListener('shown.bs.tab', fn));
    ['inventarioVista', 'filterInventarioTienda', 'filterInventarioProducto'].forEach(id => $(id).addEventListener('input', filterInventory));
    $('exportInventarioButton').addEventListener('click', exportInventario);
    $('inventarioTableBody').addEventListener('click', e => {
        const tr = e.target.closest('tr[data-tienda]');
        if (tr) verMovimientos(tr.dataset.tienda, tr.dataset.producto);
    });

    $('cargaForm').addEventListener('submit', handleCargaSubmit);
    ['cargaTienda', 'cargaProducto'].forEach(id => $(id).addEventListener('change', mostrarSaldoCarga));
    $('plantillaCargaButton').addEventListener('click', descargarPlantillaCarga);
    $('archivoCarga').addEventListener('change', e => { if (e.target.files[0]) leerArchivoCarga(e.target.files[0]); });
    $('masivaCancelar').addEventListener('click', limpiarCargaMasiva);
    $('masivaConfirmar').addEventListener('click', confirmarCargaMasiva);
    $('pills-carga-tab').addEventListener('shown.bs.tab', () => {
        $('masivaTiendaNota').textContent = !esAdmin() && perfil?.tienda ? `Todo se carga en su bodega: ${perfil.tienda}` : '';
    });
    ['filterCargasTienda', 'filterCargasProducto'].forEach(id => $(id).addEventListener('input', renderCargas));
    $('cargasTableBody').addEventListener('click', e => {
        const b = e.target.closest('.delete-carga');
        if (b) eliminarCarga(Number(b.dataset.id));
    });

    $('newReferenciaButton').addEventListener('click', () => abrirModalReferencia());
    $('saveReferenciaButton').addEventListener('click', guardarReferencia);
    $('filterReferencias').addEventListener('input', renderReferencias);
    $('exportReferenciasButton').addEventListener('click', exportReferencias);
    $('referenciasTableBody').addEventListener('click', e => {
        const b = e.target.closest('.edit-ref');
        if (b) abrirModalReferencia(referencias.find(r => r.nombre === b.dataset.nombre));
    });

    ['movTienda', 'movProducto'].forEach(id => $(id).addEventListener('change', loadMovimientos));

    // Traslados
    $('trasladoForm').addEventListener('submit', enviarTraslado);
    ['trasladoOrigen', 'trasladoProducto'].forEach(id => $(id).addEventListener('change', () => { prepararDestinos(); mostrarSaldoTraslado(); }));
    $('filterTrasladoEstado').addEventListener('input', renderTraslados);
    $('exportTrasladosButton').addEventListener('click', exportTraslados);
    ['porRecibirBody', 'trasladosBody'].forEach(id => $(id).addEventListener('click', e => {
        const b = e.target.closest('[data-accion]');
        if (b) (b.dataset.accion === 'recibir' ? recibirTraslado : anularTraslado)(Number(b.dataset.id));
    }));
    $('exportMovimientosButton').addEventListener('click', exportMovimientos);

    // Clientes
    $('clientes-tab').addEventListener('shown.bs.tab', loadClientesData);
    $('filterClientes').addEventListener('input', filterClientes);
    $('filterClientesTipo').addEventListener('input', filterClientes);
    // Al elegir otro vendedor dueño en un cliente nuevo, cambia el código propuesto
    $('clientResponsable').addEventListener('change', () => { if (!$('editClientId').value) mostrarProximoCodigo(); });
    $('newClientButton').addEventListener('click', () => abrirModalCliente({}, 'clientes'));
    $('clientesTableBody').addEventListener('click', e => {
        const b = e.target.closest('.edit-client');
        if (b) abrirModalCliente(fullClientesData.find(c => c.id === Number(b.dataset.id)), 'clientes');
    });

    // Maestros
    construirMaestros();
    $('maestros-tab').addEventListener('shown.bs.tab', () => run(cargarMaestros));
    $('maestros').addEventListener('submit', e => {
        if (e.target.classList.contains('maestro-editar-form')) { e.preventDefault(); renombrarMaestro(e.target); return; }
        if (!e.target.classList.contains('maestro-form')) return;
        e.preventDefault();
        agregarMaestro(e.target.dataset.maestro, e.target.querySelector('input'), e.target.querySelector('.maestro-clase-nueva')?.value);
    });
    $('maestros').addEventListener('change', e => {
        if (e.target.classList.contains('maestro-activo')) cambiarActivoMaestro(e.target);
        if (e.target.classList.contains('maestro-unidad')) cambiarUnidadTipo(e.target);
        else if (e.target.classList.contains('maestro-clase')) cambiarClaseTienda(e.target);
    });
    $('maestros').addEventListener('click', e => {
        const b = e.target.closest('.maestro-delete');
        if (b) eliminarMaestro(b.dataset.maestro, b.dataset.nombre);
        const ed = e.target.closest('.maestro-editar');
        if (ed && esAdmin()) editarMaestro(ed.dataset.maestro, ed.dataset.nombre);
        if (e.target.closest('.maestro-cancelar')) editarMaestro(null);
    });
    $('maestros').addEventListener('input', e => {
        if (e.target.classList.contains('maestro-buscar')) renderMaestro(e.target.dataset.maestro);
    });
    $('maestros').addEventListener('keydown', e => {
        if (e.key === 'Escape' && e.target.closest('.maestro-editar-form')) editarMaestro(null);
    });

    // Usuarios (administradores)
    $('usuarios-tab').addEventListener('shown.bs.tab', loadUsuarios);
    registrarJerarquias();
    registrarCaja();
    registrarDevoluciones();
    registrarModuloDevoluciones();
    registrarProductos();
    registrarInventarioFisico();
    registrarPlanes();
    registrarAprobacionCaja();
    registrarRangos();
    registrarGestionClientes();
    $('intOrgArbol').addEventListener('click', e => { const b = e.target.closest('.org-nodo'); if (b) abrirFicha(b.dataset.uid, 'periodo'); });
    $('jerOrg').addEventListener('click', e => { const b = e.target.closest('.org-nodo'); if (b) abrirFicha(b.dataset.uid, 'mes'); });
    $('jerBodega').addEventListener('change', () => run(async () => { if (!perfiles.length) await cargarPerfiles(); renderOrganigrama($('jerOrg'), $('jerBodega').value, 'mes'); }));
    registrarVerificacion();
    registrarCuadre();
    $('usuarioForm').addEventListener('submit', agregarUsuario);
    $('usuariosTableBody').addEventListener('change', e => {
        if (e.target.matches('.usr-activo')) actualizarUsuario(e.target, { activo: e.target.checked });
        if (e.target.matches('.usr-tienda')) actualizarUsuario(e.target, { tienda: e.target.value || null });
        if (e.target.matches('.usr-vendedor')) actualizarUsuario(e.target, { vendedor: e.target.value || null });
        if (e.target.matches('.usr-rango')) guardarRangoUsuario(e.target.closest('tr'));
    });
    $('usuariosTableBody').addEventListener('click', e => {
        const fo = e.target.closest('.usr-foto'); if (fo) { subirFoto(fo.dataset.id); return; }
        const b = e.target.closest('.usr-password');
        if (b) abrirCambioPassword(b.dataset.id, b.dataset.nombre);
    });

    // Datos en bruto
    $('datosTabla').innerHTML = TABLAS_DATOS.map((t, i) => `<option value="${i}">${esc(t.titulo)}</option>`).join('');
    $('datos-tab').addEventListener('shown.bs.tab', loadDatos);
    $('datosTabla').addEventListener('change', loadDatos);
    $('filterDatos').addEventListener('input', filterDatos);

    // Exportar a Excel (exporta lo que está filtrado en pantalla)
    $('exportHistoricoButton').addEventListener('click', exportHistorico);
    $('exportSaldosButton').addEventListener('click', exportSaldos);
    $('exportEstadoButton').addEventListener('click', exportEstadoCuenta);
    $('exportCarteraDetalleButton').addEventListener('click', exportCarteraDetalle);
    $('exportClientesButton').addEventListener('click', exportClientes);
    $('exportDatosButton').addEventListener('click', exportDatos);
}

// ---------------------------------------------------------------- buscador de clientes
// Un resultado: se elige solo. Varios: lista para escoger. Ninguno: alNoEncontrar.
function crearBuscadorCliente(id, alElegir, { alNoEncontrar, filtrar } = {}) {
    const input = $(id), lista = $(id + 'Resultados');
    let resultados = [];
    const cerrar = () => lista.classList.add('d-none');
    const buscar = () => {
        const q = input.value.trim();
        if (!q) return;
        run(async () => {
            resultados = ok(await sb.rpc('buscar_clientes', { p_termino: q }));
            const antes = resultados.length;
            if (filtrar) resultados = resultados.filter(filtrar);
            resultados.forEach(recordarConsecutivo);
            ordenarPorCodigo(resultados, 'id');
            if (resultados.length === 1) { cerrar(); alElegir(resultados[0]); return; }
            if (!resultados.length) {
                cerrar();
                if (alNoEncontrar) alNoEncontrar(q); else showAlert(`No se encontró ningún cliente con "${q}"` + (antes ? ' que cumpla los filtros de bodega o vendedor de arriba' : ''), 'warning');
                return;
            }
            lista.innerHTML = resultados.map((c, i) => `<button type="button" class="list-group-item list-group-item-action" data-i="${i}">
                <span class="badge text-bg-secondary me-2">${veEquipo() ? c.id : (c.consecutivo ?? c.id)}</span>${esc(c.nombre)}${c.tipo_cliente === 'MAYORISTA' ? ' <span class="badge text-bg-warning ms-1">Mayorista</span>' : ''}
                <small class="text-muted ms-1">${esc(c.dpi || c.nit || c.telefono || '')}</small></button>`).join('');
            lista.classList.remove('d-none');
        });
    };
    $(id + 'Boton').addEventListener('click', buscar);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); buscar(); }
        if (e.key === 'Escape') cerrar();
    });
    lista.addEventListener('click', e => {
        const b = e.target.closest('[data-i]');
        if (b) { cerrar(); recordarConsecutivo(resultados[Number(b.dataset.i)]); alElegir(resultados[Number(b.dataset.i)]); }
    });
    document.addEventListener('click', e => { if (!lista.contains(e.target) && e.target !== input) cerrar(); });
}

// ---------------------------------------------------------------- clientes (ficha)
// Campos del modal <-> columnas de la tabla clientes
const CAMPOS_CLIENTE = {
    newClientDPI: 'dpi', newClientNIT: 'nit', newClientNombre: 'nombre',
    newClientFechaNac: 'fecha_nacimiento', newClientDepto: 'departamento',
    newClientTel: 'telefono', newClientTel2: 'telefono2', newClientCorreo: 'correo',
    newClientDireccion: 'direccion', newClientNIT2: 'nit2', newClientCodigo: 'codigo_cliente',
    newClientTipo: 'tipo_cliente',
};
let origenModalCliente = 'venta'; // 'venta' llena el formulario de venta al guardar

// c.id presente = edición; origen: 'venta' o 'clientes'
function abrirModalCliente(c = {}, origen = 'clientes') {
    origenModalCliente = origen;
    $('createClientForm').reset();
    $('editClientId').value = c.id || '';
    $('clientModalTitle').textContent = c.id ? 'Editar Cliente' : 'Crear Nuevo Cliente';
    $('clientModalId').textContent = c.id ? textoCodigo(c) : 'se asigna automáticamente al guardar';
    for (const [id, col] of Object.entries(CAMPOS_CLIENTE)) {
        if (id === 'newClientDepto') setSelectValue(id, c[col]); else $(id).value = c[col] ?? '';
    }
    // Mayorista: solo el administrador lo asigna
    if (!c.tipo_cliente) $('newClientTipo').value = 'MINORISTA';
    $('newClientTipo').disabled = !esAdmin();
    $('newClientTipoAyuda').textContent = esAdmin() ? '' : 'Solo el administrador crea clientes mayoristas.';
    // Saldo inicial: al crear se escribe; al editar se carga el que tiene para poder cambiarlo
    saldoInicialOriginal = null;
    $('saldoInicialFecha').value = hoyISO();
    $('saldoInicialEstado').textContent = '(opcional)';
    $('saldoInicialAyuda').textContent = 'Queda registrado como una venta "SALDO INICIAL" y suma a lo que debe el cliente.';
    // Solo el dueño o el admin lo cambian (un supervisor no edita clientes de su equipo)
    const puedeSaldo = !c.id || esAdmin() || c.creado_por === perfil.id;
    $('saldoInicialGrupo').classList.toggle('d-none', !puedeSaldo);
    if (c.id && puedeSaldo) cargarSaldoInicial(c.id);
    aplicarTiendaUsuario();  // el reset del formulario borra la tienda fija
    // Vendedor dueño: el administrador lo elige al crear o al editar
    $('clientResponsableGrupo').classList.toggle('d-none', !esAdmin());
    if (esAdmin()) {
        $('clientResponsable').innerHTML = (c.id ? '<option value="">(sin asignar: solo administradores)</option>' : '') +
            perfiles.map(p => `<option value="${p.id}">${esc(p.nombre || p.email)}${p.id === perfil.id ? ' (usted)' : ''}${p.rango_desde ? ` · códigos ${p.rango_desde}-${p.rango_hasta}` : ''}${p.activo ? '' : ' (inactivo)'}</option>`).join('');
        $('clientResponsable').value = c.id ? (c.creado_por ?? '') : perfil.id;
    }
    if (!c.id) mostrarProximoCodigo();
    createClientModal.show();
}

// Saldo inicial actual del cliente (venta "SALDO INICIAL") y lo que ya se le abonó
let saldoInicialOriginal = null;
const valoresSaldoInicial = () => ({
    valor: String(num($('saldoInicialValor').value)), fecha: $('saldoInicialFecha').value,
    tienda: $('saldoInicialTienda').value, vendedor: $('saldoInicialVendedor').value,
});
async function cargarSaldoInicial(clienteId) {
    $('saldoInicialEstado').textContent = '(cargando…)';
    const [ventas, envios] = await Promise.all([
        sb.from('ventas').select('valor_total,fecha_venta,tienda,vendedor,envio,pedido_id').eq('cliente_id', clienteId).eq('producto', 'SALDO INICIAL').then(ok),
        sb.rpc('envios_cliente', { p_cliente: clienteId }).then(ok),
    ]);
    if (String(clienteId) !== $('editClientId').value) return;   // se abrió otra ficha
    const v = ventas[0];
    if (v) {
        $('saldoInicialValor').value = num(v.valor_total).toFixed(2);
        $('saldoInicialFecha').value = String(v.fecha_venta || hoyISO()).slice(0, 10);
        setSelectValue('saldoInicialTienda', v.tienda || '');
        setSelectValue('saldoInicialVendedor', v.vendedor || '');
        const e = envios.find(x => x.envio === ((v.envio || '').trim() || v.pedido_id));
        const abonado = num(e?.pagado);
        $('saldoInicialEstado').textContent = `(envío ${(v.envio || '').trim() || v.pedido_id})`;
        $('saldoInicialAyuda').textContent = abonado > 0.005
            ? `Ya se abonaron ${fmtQ(abonado)} a este saldo; queda pendiente ${fmtQ(e.saldo)}. El valor no puede ser menor que lo abonado.`
            : 'Puede cambiar el valor, la fecha, la tienda o el vendedor. En 0 se elimina el saldo inicial.';
        $('saldoInicialValor').min = abonado > 0.005 ? abonado.toFixed(2) : '0';
    } else {
        $('saldoInicialEstado').textContent = '(no tiene)';
        $('saldoInicialAyuda').textContent = 'Si el cliente debía algo antes de registrarse, escriba el valor y se agrega como "SALDO INICIAL".';
        $('saldoInicialValor').min = '0';
    }
    saldoInicialOriginal = valoresSaldoInicial();
}

// "1003 · consecutivo 3 de Pablo" (admin) o "3" (vendedor)
function textoCodigo(c) {
    if (!veEquipo()) return String(c.consecutivo ?? c.id);
    const dueno = nombreUsuario(c.creado_por);
    return `${c.id}` + (c.consecutivo != null ? ` · consecutivo ${c.consecutivo}${dueno ? ` de ${dueno}` : ''}` : '');
}

// Código que tendrá el cliente nuevo según el rango del usuario
async function mostrarProximoCodigo() {
    const dueno = esAdmin() ? ($('clientResponsable').value || perfil.id) : null;
    const { data, error } = await sb.rpc('proximo_codigo_cliente', { p_dueno: dueno });
    if (error || $('editClientId').value) return;   // base sin actualizar o se abrió otra ficha
    const s = unico(data);
    $('clientModalId').textContent = !s || s.codigo === null ? 'el rango de códigos de ese vendedor está lleno: amplíelo en Usuarios'
        : `${textoCodigo({ id: s.codigo, consecutivo: s.consecutivo, creado_por: dueno })} (se confirma al guardar)`;
}

function saveNewClient() {
    const d = {};
    for (const [id, col] of Object.entries(CAMPOS_CLIENTE)) d[col] = $(id).value.trim() || null;
    if (!d.nombre) { $('newClientNombre').reportValidity(); return; }
    if (d.correo && !$('newClientCorreo').checkValidity()) { $('newClientCorreo').reportValidity(); return; }
    const id = $('editClientId').value;
    const saldo = num($('saldoInicialValor').value);
    // No se puede bajar el saldo inicial por debajo de lo ya abonado
    if (!$('saldoInicialValor').checkValidity()) { $('saldoInicialValor').reportValidity(); return; }
    run(async () => {
        let c;
        if (esAdmin()) d.creado_por = $('clientResponsable').value || null;
        else delete d.tipo_cliente;   // la base no deja a un vendedor crear mayoristas
        let saldoMsg = '';
        if (id) {
            c = ok(await sb.from('clientes').update(d).eq('id', id).select().single());
            // Saldo inicial: solo si se cambió algo
            const nuevo = valoresSaldoInicial();
            if (saldoInicialOriginal && JSON.stringify(nuevo) !== JSON.stringify(saldoInicialOriginal)) {
                const pendiente = ok(await sb.rpc('guardar_saldo_inicial', { p_cliente: c.id, p_saldo: nuevo }));
                saldoMsg = num(nuevo.valor) > 0 ? ` · Saldo inicial ${fmtQ(nuevo.valor)} (pendiente ${fmtQ(pendiente)})` : ' · Saldo inicial eliminado';
            }
        } else {
            c = unico(ok(await sb.rpc('crear_cliente', {
                p_cliente: d,
                p_saldo: saldo > 0 ? {
                    valor: saldo, fecha: $('saldoInicialFecha').value,
                    tienda: $('saldoInicialTienda').value, vendedor: $('saldoInicialVendedor').value,
                } : null,
            })));
        }
        createClientModal.hide();
        recordarConsecutivo(c);
        if (origenModalCliente === 'venta') {
            ponerClienteEnVenta(c);
        } else if (origenModalCliente === 'gestion') {
            cargarGestionClientes();
        } else {
            // Al reasignarlo a un vendedor con rango, el cliente puede cambiar de código
            const i = fullClientesData.findIndex(x => x.id === (id ? Number(id) : c.id));
            if (i >= 0) fullClientesData[i] = c; else fullClientesData.unshift(c);
            filterClientes();
        }
        showAlert(id ? (Number(id) !== c.id ? `Cliente actualizado. Nuevo código: ${textoCodigo(c)}` : `Cliente ${cod(c.id)} actualizado con éxito`) + saldoMsg
            : `Cliente creado. Código cliente: ${textoCodigo(c)}` + (saldo > 0 ? ` · Saldo inicial ${fmtQ(saldo)} registrado` : ''), 'success');
    });
}

// ---------------------------------------------------------------- venta: elegir cliente del listado
let listaClientesModal, listaClientes = [];
// Desde dónde se abrió el listado: qué hacer al elegir y qué clientes mostrar
let listaClientesUso = null;
const sinTildes = v => norm(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function registrarListaClientes() {
    listaClientesModal = new bootstrap.Modal($('listaClientesModal'));
    // Venta y Pagos: solo clientes propios (el admin, todos). Pedidos: todos los que el usuario puede ver.
    $('listaClientesBoton').addEventListener('click', () => abrirListaClientes({
        entrada: 'clientDPI', soloPropios: true, crear: true, titulo: 'Elegir cliente para la venta', alElegir: ponerClienteEnVenta }));
    $('pagoListaClientes').addEventListener('click', () => abrirListaClientes({
        entrada: 'pagoCliente', soloPropios: true, titulo: 'Elegir cliente para registrar el pago', alElegir: seleccionarClientePago }));
    $('pedidosListaClientes').addEventListener('click', () => abrirListaClientes({
        entrada: 'searchEnvioInput', soloPropios: false, titulo: 'Ver los pedidos de un cliente', alElegir: c => {
            $('searchPedidoCampo').value = 'codigo';
            $('searchEnvioInput').value = cod(c.id);
            buscarPedidos();
        } }));
    $('listaClientesModal').addEventListener('shown.bs.modal', () => $('listaClientesBuscar').focus());
    $('listaClientesBuscar').addEventListener('input', renderListaClientes);
    $('listaClientesBuscar').addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        $('listaClientesBody').querySelector('[data-id]')?.click();   // Enter elige el primero
    });
    $('listaClientesBody').addEventListener('click', e => {
        const b = e.target.closest('[data-id]');
        if (!b) return;
        const c = listaClientes.find(x => String(x.id) === b.dataset.id);
        listaClientesModal.hide();
        listaClientesUso.alElegir(c);
        if (listaClientesUso.entrada === 'clientDPI') showAlert(`Cliente ${cod(c.id)} · ${c.nombre} seleccionado`, 'success');
    });
    $('listaClientesNuevo').addEventListener('click', () => {
        const q = $('listaClientesBuscar').value.trim();
        listaClientesModal.hide();
        abrirModalCliente(/^\d[\d-]*$/.test(q) ? { dpi: q } : q ? { nombre: q } : {}, 'venta');
    });
}

function abrirListaClientes(uso) {
    listaClientesUso = uso;
    $('listaClientesTitulo').textContent = uso.titulo;
    $('listaClientesNuevo').classList.toggle('d-none', !uso.crear);
    // Lo escrito en el buscador pasa al listado (en la venta, si todavía no hay cliente elegido)
    const escrito = $(uso.entrada).value.trim();
    const yaElegido = uso.entrada === 'clientDPI' ? !!$('clientId').dataset.real
        : uso.entrada === 'pagoCliente' ? !!clientePago && escrito === `${clientePago.id} · ${clientePago.nombre}` : false;
    $('listaClientesBuscar').value = escrito && !yaElegido && !(uso.entrada === 'searchEnvioInput' && $('searchPedidoCampo').value !== 'todo' && $('searchPedidoCampo').value !== 'cliente') ? escrito : '';
    $('listaClientesBody').innerHTML = '<div class="list-group-item text-muted">Cargando clientes…</div>';
    listaClientesModal.show();
    run(async () => {
        if (veEquipo() && !perfiles.length) await cargarPerfiles();
        const todos = await fetchAll(() => sb.from('clientes')
            .select('id,consecutivo,nombre,dpi,nit,telefono,telefono2,tipo_cliente,departamento,creado_por').order('id'));
        // Ventas y pagos solo a clientes propios (el admin, a cualquiera)
        listaClientes = ordenarPorCodigo(todos.filter(c => !uso.soloPropios || esAdmin() || c.creado_por === perfil.id), 'id');
        listaClientes.forEach(recordarConsecutivo);
        renderListaClientes();
    });
}

const MAX_LISTA_CLIENTES = 200;
function renderListaClientes() {
    // Cada palabra escrita debe aparecer en alguno de los datos del cliente
    const palabras = sinTildes($('listaClientesBuscar').value).split(/\s+/).filter(Boolean);
    const d = listaClientes.filter(c => {
        const texto = sinTildes([cod(c.id), c.id, c.nombre, c.dpi, c.nit, c.telefono, c.telefono2, c.departamento,
            veEquipo() ? nombreUsuario(c.creado_por) : ''].filter(Boolean).join(' '));
        return palabras.every(p => texto.includes(p));
    });
    $('listaClientesBody').innerHTML = d.slice(0, MAX_LISTA_CLIENTES).map(c => `<button type="button" class="list-group-item list-group-item-action" data-id="${c.id}">
        <div class="d-flex justify-content-between align-items-center gap-2">
          <span><span class="badge text-bg-secondary me-2">${esc(cod(c.id))}</span><strong>${esc(c.nombre)}</strong>${c.tipo_cliente === 'MAYORISTA' ? ' <span class="badge text-bg-warning ms-1">Mayorista</span>' : ''}</span>
          <i class="bi bi-chevron-right text-muted"></i></div>
        <div class="small text-muted mt-1">${[c.dpi && `DPI ${esc(c.dpi)}`, c.nit && `NIT ${esc(c.nit)}`, c.telefono && `Tel. ${esc(c.telefono)}`, c.departamento && esc(c.departamento),
            veEquipo() && c.creado_por && c.creado_por !== perfil.id && `Vendedor: ${esc(nombreUsuario(c.creado_por))}`].filter(Boolean).join(' · ') || '&nbsp;'}</div>
      </button>`).join('')
        || `<div class="list-group-item text-muted">${listaClientes.length ? 'Ningún cliente coincide. Puede crearlo con el botón de abajo.' : 'Todavía no tiene clientes.'}</div>`;
    $('listaClientesInfo').textContent = `${d.length} de ${listaClientes.length} cliente(s)` + (d.length > MAX_LISTA_CLIENTES ? ` · se muestran ${MAX_LISTA_CLIENTES}; escriba más para afinar` : '');
}

function ponerClienteEnVenta(c) {
    recordarConsecutivo(c);
    $('clientId').dataset.real = c.id ?? '';
    $('clientId').value = cod(c.id);
    $('clientDPI').value = c.dpi || c.nit || c.nombre;
    $('clientName').value = c.nombre;
    $('clientNIT').value = c.nit || '';
}

// ---------------------------------------------------------------- ventas
const getOptionsHTML = (opts, sel, crear) => {
    // Si el valor guardado ya no está en Maestros se conserva igual
    const lista = sel && !opts.includes(sel) ? [...opts, sel] : opts;
    return `<option value="">...</option>` +
        lista.map(x => `<option value="${esc(x)}" ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('') + opcionCrear(crear);
};

// Lo que se vende y se controla en inventario es el Tipo (material) de Maestros.
// La tabla "productos" (referencias) es una copia automática de los tipos.
const tiposConInventario = () => referencias.filter(r => r.activo && r.controla_inventario)
    .sort((a, b) => (a.unidad === 'GRAMOS' ? 0 : 1) - (b.unidad === 'GRAMOS' ? 0 : 1) || (a.orden || 0) - (b.orden || 0))
    .map(r => r.nombre);

function addProductLine(d = {}) {
    const r = document.createElement('tr');
    r.innerHTML = `
        <td><select class="form-select form-select-sm product-tipo" data-crear="tipos" required>${getOptionsHTML(dropdownData.tipos, d.tipo || d.producto, 'tipos')}</select></td>
        <td><input type="number" class="form-control form-control-sm product-cantidad" value="${esc(d.cantidad ?? 1)}" step="any" required></td>
        <td><input type="number" class="form-control form-control-sm product-valor-unitario" value="${esc(d.valor_unitario ?? 0)}" step="0.01" required></td>
        <td><input type="text" class="form-control form-control-sm product-valor-total" value="${esc(num(d.valor_total).toFixed(2))}" readonly></td>
        <td><button type="button" class="btn btn-danger btn-sm delete-row">X</button></td>`;
    $('productLines').appendChild(r);
}

function updateLineTotal(e) {
    if (e.target.classList.contains('product-cantidad') || e.target.classList.contains('product-valor-unitario')) {
        const r = e.target.closest('tr');
        const c = num(r.querySelector('.product-cantidad').value);
        const v = num(r.querySelector('.product-valor-unitario').value);
        r.querySelector('.product-valor-total').value = (c * v).toFixed(2);
        updateSubtotal();
    }
}

function updateSubtotal() {
    let t = 0;
    document.querySelectorAll('.product-valor-total').forEach(i => t += num(i.value));
    $('subtotal').value = t.toFixed(2);
}

function handleFormSubmit(e) {
    e.preventDefault();
    const header = {
        tienda: $('tiendaSelect').value,
        vendedor: $('vendedorSelect').value,
        clienteNombre: $('clientName').value,
        clienteDPI: $('clientDPI').value,
        clienteId: $('clientId').dataset.real || '',
        pedidoId: $('pedidoId').value,
    };
    const productLines = [...document.querySelectorAll('#productLines tr')].map(r => ({
        tipo: r.querySelector('.product-tipo').value,
        producto: r.querySelector('.product-tipo').value,
        cantidad: r.querySelector('.product-cantidad').value,
        valorUnitario: r.querySelector('.product-valor-unitario').value,
        valorTotal: r.querySelector('.product-valor-total').value,
    }));
    if (!header.tienda || !header.vendedor || !header.clienteNombre || productLines.length === 0) {
        showAlert('Complete los datos requeridos (cliente, tienda, vendedor y al menos un producto)', 'warning');
        return;
    }
    const formaPago = $('formaPago').value;
    if (formaPago === 'EFECTIVO' && !header.clienteId) { showAlert('Una venta en efectivo debe tener un cliente registrado (búsquelo o créelo).', 'warning'); return; }
    const fuera = lineasFueraRango(productLines);
    if (fuera.length && !confirm(`Precio fuera del rango permitido de hoy:\n\n${fuera.join('\n')}\n\n¿Registrar la venta de todas formas?`)) return;
    const bajo = lineasBajoTasa(header.vendedor, productLines);
    if (bajo.length && !confirm(`Precio por debajo de la tasa preferencial de ${header.vendedor}:\n\n${bajo.join('\n')}\n\n¿Registrar la venta de todas formas?`)) return;
    const venta = { header, productLines, summary: { envio: $('envio').value.trim(), factura: $('factura').value.trim(), formaPago } };
    const clave = $('envioOriginal').value;

    run(async () => {
        if (!clave) {
            const faltantes = await verificarStock(header.tienda, productLines);
            if (faltantes.length && !confirm('Inventario insuficiente:\n\n' + faltantes.join('\n') + '\n\n¿Registrar la venta de todas formas?')) return;
            const id = ok(await sb.rpc('registrar_venta', { p_venta: venta }));
            const total = productLines.reduce((t, l) => t + num(l.valorTotal), 0);
            showAlert(formaPago === 'EFECTIVO'
                ? `Venta en efectivo registrada. Pedido: ${id} · ${fmtQ(total)} pagados y sumados a su caja menor`
                : `Venta registrada con éxito. Pedido: ${id} · Fecha: ${fmtFecha(hoyISO())}`, 'success');
        } else {
            const m = ok(await sb.rpc('actualizar_venta', { p_envio: clave, p_venta: venta }));
            showAlert(m, 'success');
        }
        resetForm();
    });
}

// Compara lo que se va a vender con el saldo de la tienda (solo referencias que controlan inventario)
async function verificarStock(tienda, lineas) {
    const pedido = {};
    for (const l of lineas) {
        const ref = referencias.find(r => r.nombre === l.producto);
        if (ref?.controla_inventario) pedido[l.producto] = (pedido[l.producto] || 0) + num(l.cantidad);
    }
    if (!Object.keys(pedido).length) return [];
    const saldos = ok(await sb.from('inventario').select('producto,saldo').eq('kt', tienda.trim().toUpperCase()));
    return Object.entries(pedido).flatMap(([producto, cant]) => {
        const s = saldos.find(x => norm(x.producto) === norm(producto));
        const disp = s ? num(s.saldo) : 0;
        return cant > disp ? [`• ${producto}: disponible ${fmt(disp)}${s ? '' : ' (sin inventario cargado)'}, se venden ${fmt(cant)}`] : [];
    });
}

// Pedido = líneas con el mismo envío (o el mismo Id interno si no tiene envío)
async function lineasPedido(clave) {
    return ok(await sb.rpc('lineas_pedido', { p_clave: clave }));
}

// Listado paginado de pedidos (sin texto = todos; cada vendedor ve solo lo suyo)
const POR_PAGINA = 1000;

async function listarPedidos({ termino = '', campo = 'todo', desde = null, hasta = null, pagina = 1 }) {
    const d = ok(await sb.rpc('listar_pedidos', { p_termino: termino, p_campo: campo, p_desde: desde || null, p_hasta: hasta || null,
                                                  p_limite: POR_PAGINA, p_offset: (pagina - 1) * POR_PAGINA }));
    return { filas: d, total: d.length ? Number(d[0].total_filas) : 0 };
}

// Botones de página (solo si hay más de una)
function paginador(contenedor, total, pagina, alCambiar) {
    const el = $(contenedor);
    const paginas = Math.ceil(total / POR_PAGINA);
    if (paginas <= 1) { el.innerHTML = ''; el.onclick = null; return; }
    const desde = Math.max(1, Math.min(pagina - 2, paginas - 4)), hasta = Math.min(paginas, desde + 4);
    const boton = (p, texto, activo = false, off = false) =>
        `<li class="page-item ${activo ? 'active' : ''} ${off ? 'disabled' : ''}"><button type="button" class="page-link" data-pagina="${p}">${texto}</button></li>`;
    let html = boton(pagina - 1, '‹', false, pagina === 1);
    if (desde > 1) html += boton(1, '1') + (desde > 2 ? boton(0, '…', false, true) : '');
    for (let p = desde; p <= hasta; p++) html += boton(p, p, p === pagina);
    if (hasta < paginas) html += (hasta < paginas - 1 ? boton(0, '…', false, true) : '') + boton(paginas, paginas);
    html += boton(pagina + 1, '›', false, pagina === paginas);
    el.innerHTML = `<ul class="pagination pagination-sm mb-0">${html}</ul>`;
    el.onclick = e => { const b = e.target.closest('[data-pagina]'); const p = Number(b?.dataset.pagina); if (p >= 1 && p <= paginas && p !== pagina) alCambiar(p); };
}

function rangoPagina(total, pagina, n, nombre = 'pedido') {
    const ini = (pagina - 1) * POR_PAGINA + 1;
    const e = v => num(v).toLocaleString('es-GT');
    return total > POR_PAGINA ? `${e(total)} ${nombre}s · mostrando ${e(ini)}–${e(ini + n - 1)}` : `${e(total)} ${nombre}(s)`;
}

function buscarPedidos(pagina = 1) {
    if (typeof pagina !== 'number') pagina = 1;
    run(async () => {
        const { filas: d, total } = await listarPedidos({ termino: $('searchEnvioInput').value.trim(), campo: $('searchPedidoCampo').value, pagina });
        $('pedidosTabla').classList.toggle('d-none', !d.length);
        $('pedidosTableBody').innerHTML = d.map(p => `<tr>
            <td class="fw-semibold">${fmtFecha(p.fecha_venta)}</td><td>${esc(p.factura)}</td><td>${esc(p.pedido_id)}</td><td>${esc(p.envio)}</td>
            <td class="num">${esc(cod(p.cliente_id))}</td><td>${esc(p.cliente)}</td><td>${esc(p.tienda)}</td><td>${esc(p.vendedor)}</td>
            <td class="num">${fmtQ(p.total)}</td>
            <td><button type="button" class="btn btn-gold btn-sm abrir-pedido" data-clave="${esc(p.clave)}">Abrir</button></td></tr>`).join('');
        $('pedidosInfo').textContent = d.length ? rangoPagina(total, pagina, d.length) : 'No se encontraron pedidos.';
        paginador('pedidosPaginas', total, pagina, buscarPedidos);
        $('pedidosTabla').closest('.tabla-scroll').scrollTop = 0;
    });
}

// ---------------------------------------------------------------- módulo de devoluciones
function registrarModuloDevoluciones() {
    $('devoluciones-tab').addEventListener('shown.bs.tab', () => cargarDevoluciones());
    $('devBuscarBtn').addEventListener('click', () => cargarDevoluciones());
    $('devBuscar').addEventListener('keydown', e => { if (e.key === 'Enter') cargarDevoluciones(); });
    ['devCampo', 'devDesde', 'devHasta'].forEach(id => $(id).addEventListener('change', () => cargarDevoluciones()));
    $('devFacturasBody').addEventListener('click', e => {
        const b = e.target.closest('.dev-marcar');
        if (b) abrirDevolucion(b.dataset.clave);
    });
    $('devRegistradasBody').addEventListener('click', e => {
        const b = e.target.closest('.dev-borrar');
        if (b) eliminarDevolucion(Number(b.dataset.id), false);
    });
}

function cargarDevoluciones(pagina = 1) {
    const desde = $('devDesde').value || null, hasta = $('devHasta').value || null;
    run(async () => {
        const [{ filas, total }, regs] = await Promise.all([
            listarPedidos({ termino: $('devBuscar').value.trim(), campo: $('devCampo').value, desde, hasta, pagina }),
            sb.rpc('listar_devoluciones', { p_desde: desde, p_hasta: hasta }).then(ok),
        ]);
        $('devFacturasBody').innerHTML = filas.map(p => {
            const dev = num(p.devuelto), todo = dev > 0 && dev >= num(p.total) - 0.005;
            return `<tr>
            <td>${fmtFecha(p.fecha_venta)}</td><td class="fw-semibold">${p.factura ? esc(p.factura) : '<span class="text-muted">—</span>'}</td><td>${esc(p.pedido_id)}</td><td>${esc(p.envio)}</td>
            <td class="num">${esc(cod(p.cliente_id))}</td><td>${esc(p.cliente)}</td><td>${esc(p.vendedor)}</td>
            <td class="num">${fmtQ(p.total)}</td>
            <td class="num">${dev > 0 ? `<span class="badge ${todo ? 'bg-danger' : 'bg-warning text-dark'}">${fmtQ(dev)}</span>` : '—'}</td>
            <td class="text-nowrap"><button type="button" class="btn btn-outline-secondary btn-sm dev-marcar" data-clave="${esc(p.clave)}"><i class="bi bi-arrow-counterclockwise me-1"></i>${dev > 0 ? 'Ver / devolver' : 'Marcar devolución'}</button></td></tr>`;
        }).join('') || '<tr><td colspan="10" class="text-muted">No se encontraron facturas.</td></tr>';
        $('devFacturasInfo').textContent = filas.length ? rangoPagina(total, pagina, filas.length, 'factura') : '';
        paginador('devFacturasPaginas', total, pagina, cargarDevoluciones);
        $('devFacturasBody').closest('.tabla-scroll').scrollTop = 0;

        $('devRegistradasBody').innerHTML = regs.map(d => `<tr>
            <td>${fmtFecha(d.fecha_devolucion)}</td><td>${esc(d.factura)}</td><td>${esc([d.pedido_id, d.clave !== d.pedido_id ? d.clave : ''].filter(Boolean).join(' / '))}</td>
            <td>${d.cliente_id ? `${esc(cod(d.cliente_id))} · ` : ''}${esc(d.cliente)}</td><td>${esc(d.vendedor)}</td><td>${esc(d.producto)}</td>
            <td class="num">${fmt(d.cantidad)}</td><td class="num">${fmtQ(d.valor)}</td><td class="small">${esc(d.motivo)}</td><td class="small">${esc(d.registrado_por)}</td>
            <td class="text-end">${esAdmin() || d.creado_por === perfil.id ? `<button type="button" class="btn btn-outline-danger btn-sm dev-borrar" data-id="${d.id}" title="Eliminar devolución" aria-label="Eliminar devolución"><i class="bi bi-trash"></i></button>` : ''}</td></tr>`).join('')
            || '<tr><td colspan="11" class="text-muted">No hay devoluciones registradas.</td></tr>';
        $('devRegistradasTotal').textContent = regs.length ? `${regs.length} · ${fmtQ(regs.reduce((t, d) => t + num(d.valor), 0))}` : '';
    });
}

function refrescarDevoluciones() {
    if ($('devoluciones').classList.contains('active')) cargarDevoluciones();
}

// ---------------------------------------------------------------- devoluciones de un pedido
let devolucionModal, devolucionClave = null, devolucionProductos = [];
let devolucionSaldo = null;   // pedido de SALDO INICIAL (solo admin): { total, devuelto, disponible, tienda }

function registrarDevoluciones() {
    devolucionModal = new bootstrap.Modal($('devolucionModal'));
    $('devolucionButton').addEventListener('click', () => abrirDevolucion($('envioOriginal').value));
    $('devolucionGuardar').addEventListener('click', guardarDevolucion);
    $('devolucionAgregar').addEventListener('click', () => { $('devolucionLineas').insertAdjacentHTML('beforeend', filaDevolucionSaldo()); });
    $('devolucionLineas').addEventListener('click', e => { if (e.target.closest('.dev-quitar')) { e.target.closest('tr').remove(); totalDevolucion(); } });
    $('devolucionLineas').addEventListener('input', e => {
        // Al cambiar la cantidad se propone el valor proporcional (se puede ajustar)
        if (e.target.classList.contains('dev-cant') && !devolucionSaldo) {
            const p = devolucionProductos[Number(e.target.dataset.i)];
            const v = e.target.closest('tr').querySelector('.dev-valor');
            v.value = num(e.target.value) > 0 && p.cantidad > 0 ? Math.min(p.valorDisp, num(e.target.value) * p.valor / p.cantidad).toFixed(2) : '';
        }
        totalDevolucion();
    });
    $('devolucionAnteriores').addEventListener('click', e => {
        const b = e.target.closest('.dev-eliminar');
        if (b) eliminarDevolucion(Number(b.dataset.id));
    });
}

function totalDevolucion() {
    $('devolucionTotal').textContent = fmtQ([...document.querySelectorAll('#devolucionLineas .dev-valor')].reduce((t, i) => t + num(i.value), 0));
}

function abrirDevolucion(clave) {
    if (!clave) return;
    run(async () => {
        const [lineas, previas] = await Promise.all([
            lineasPedido(clave),
            sb.from('devoluciones').select('*').eq('envio', clave).order('id').then(ok),
        ]);
        devolucionClave = clave;
        // Pedido de SALDO INICIAL: no tiene productos ni salida de inventario; solo el administrador
        const lineasSaldo = lineas.filter(l => (l.producto || '').toUpperCase() === 'SALDO INICIAL');
        if (lineasSaldo.length && lineasSaldo.length === lineas.length) {
            if (!esAdmin()) { showAlert('Este pedido es un saldo inicial (sin productos ni inventario): solo un administrador puede registrarle devoluciones.', 'warning'); return; }
            abrirDevolucionSaldo(lineas, previas);
            return;
        }
        devolucionSaldo = null;
        $('devolucionAgregar').classList.add('d-none');
        $('devolucionHead').innerHTML = '<tr><th>Producto</th><th class="num">Vendido</th><th class="num">Ya devuelto</th><th class="num" style="width: 130px">Devolver cant.</th><th class="num" style="width: 150px">Devolver Q</th></tr>';
        const prod = {};
        lineas.filter(l => (l.producto || '').toUpperCase() !== 'SALDO INICIAL').forEach(l => {
            const x = prod[l.producto] ??= { producto: l.producto, cantidad: 0, valor: 0, devCant: 0, devValor: 0 };
            x.cantidad += num(l.cantidad); x.valor += num(l.valor_total);
        });
        previas.filter(d => !d.de_saldo_inicial).forEach(d => { const x = prod[d.producto]; if (x) { x.devCant += num(d.gramos); x.devValor += num(d.valor); } });
        devolucionProductos = Object.values(prod).map(x => ({ ...x, cantDisp: Math.max(0, x.cantidad - x.devCant), valorDisp: Math.max(0, x.valor - x.devValor) }));
        const h = lineas[0] || {};
        $('devolucionTitulo').textContent = `Devolución · pedido ${h.pedido_id || clave}`;
        $('devolucionInfo').textContent = [h.envio && `Envío ${h.envio}`, h.cliente && `Cliente ${cod(h.cliente_id)} · ${h.cliente}`, h.tienda && `Tienda ${h.tienda}`,
            `vendido el ${fmtFecha(h.fecha_venta)}`].filter(Boolean).join(' · ');
        $('devolucionLineas').innerHTML = devolucionProductos.map((p, i) => `<tr>
            <td class="fw-semibold">${esc(p.producto)}</td>
            <td class="num">${fmt(p.cantidad)}<div class="small text-muted">${fmtQ(p.valor)}</div></td>
            <td class="num">${p.devCant || p.devValor ? `${fmt(p.devCant)}<div class="small text-muted">${fmtQ(p.devValor)}</div>` : '—'}</td>
            <td><input type="number" class="form-control form-control-sm text-end dev-cant" data-i="${i}" min="0" max="${p.cantDisp}" step="0.01" ${p.cantDisp <= 0 && p.valorDisp <= 0 ? 'disabled' : ''} aria-label="Cantidad a devolver de ${esc(p.producto)}"></td>
            <td><input type="number" class="form-control form-control-sm text-end dev-valor" data-i="${i}" min="0" max="${p.valorDisp.toFixed(2)}" step="0.01" ${p.valorDisp <= 0 ? 'disabled' : ''} aria-label="Valor a devolver de ${esc(p.producto)}"></td></tr>`).join('')
            || '<tr><td colspan="5" class="text-muted">El pedido no tiene productos para devolver.</td></tr>';
        $('devolucionFecha').value = hoyISO();
        $('devolucionMotivo').value = '';
        $('devolucionAnterioresBox').classList.toggle('d-none', !previas.length);
        $('devolucionAnteriores').innerHTML = previas.map(d => `<tr><td>${fmtFecha(d.fecha_devolucion)}</td><td>${esc(d.producto)}</td>
            <td class="num">${fmt(d.gramos)}</td><td class="num">${fmtQ(d.valor)}</td><td class="small">${esc(d.motivo)}</td>
            <td class="text-end">${esAdmin() || d.creado_por === perfil.id ? `<button type="button" class="btn btn-outline-danger btn-sm dev-eliminar" data-id="${d.id}" title="Eliminar devolución"><i class="bi bi-trash"></i></button>` : ''}</td></tr>`).join('');
        totalDevolucion();
        devolucionModal.show();
    });
}

// Devolución sobre un SALDO INICIAL: el administrador elige producto, cantidad y valor
const filaDevolucionSaldo = () => `<tr>
    <td><select class="form-select form-select-sm dev-prod" aria-label="Producto devuelto"><option value="">Seleccione…</option>${(maestros.tipos || []).filter(t => t.activo !== false)
        .map(t => `<option value="${esc(t.nombre)}">${esc(t.nombre)}${unidadDeTipo(t) === 'SIN' ? ' (servicio, sin inventario)' : ''}</option>`).join('')}</select></td>
    <td><input type="number" class="form-control form-control-sm text-end dev-cant" min="0" step="0.01" aria-label="Cantidad devuelta"></td>
    <td><input type="number" class="form-control form-control-sm text-end dev-valor" min="0" step="0.01" aria-label="Valor devuelto"></td>
    <td class="text-end"><button type="button" class="btn btn-outline-danger btn-sm dev-quitar" title="Quitar" aria-label="Quitar producto"><i class="bi bi-x-lg"></i></button></td></tr>`;

function abrirDevolucionSaldo(lineas, previas) {
    const h = lineas[0] || {};
    const total = lineas.reduce((t, l) => t + num(l.valor_total), 0);
    const devuelto = previas.filter(d => d.de_saldo_inicial).reduce((t, d) => t + num(d.valor), 0);
    devolucionSaldo = { total, devuelto, disponible: Math.max(0, total - devuelto), tienda: h.tienda };
    devolucionProductos = [];
    $('devolucionTitulo').textContent = `Devolución sobre saldo inicial · ${h.envio || h.pedido_id}`;
    $('devolucionInfo').innerHTML = `${esc([h.cliente && `Cliente ${cod(h.cliente_id)} · ${h.cliente}`, h.tienda && `Tienda ${h.tienda}`].filter(Boolean).join(' · '))}<br>
        <span class="badge text-bg-warning">Saldo inicial</span> Este pedido no tiene productos ni salida de inventario. Elija el producto devuelto:
        la <b>cantidad entra al inventario de ${esc(h.tienda || 'la tienda')}</b> y el <b>valor se descuenta de lo que debe el cliente</b>.
        Saldo inicial ${fmtQ(total)} · ya devuelto ${fmtQ(devuelto)} · <b>disponible ${fmtQ(devolucionSaldo.disponible)}</b>.`;
    $('devolucionHead').innerHTML = '<tr><th>Producto</th><th class="num" style="width: 130px">Cantidad</th><th class="num" style="width: 150px">Valor Q</th><th></th></tr>';
    $('devolucionLineas').innerHTML = filaDevolucionSaldo();
    $('devolucionAgregar').classList.remove('d-none');
    $('devolucionFecha').value = hoyISO();
    $('devolucionMotivo').value = '';
    $('devolucionAnterioresBox').classList.toggle('d-none', !previas.length);
    $('devolucionAnteriores').innerHTML = previas.map(d => `<tr><td>${fmtFecha(d.fecha_devolucion)}</td><td>${esc(d.producto)}</td>
        <td class="num">${fmt(d.gramos)}</td><td class="num">${fmtQ(d.valor)}</td><td class="small">${esc(d.motivo)}</td>
        <td class="text-end"><button type="button" class="btn btn-outline-danger btn-sm dev-eliminar" data-id="${d.id}" title="Eliminar devolución"><i class="bi bi-trash"></i></button></td></tr>`).join('');
    totalDevolucion();
    devolucionModal.show();
}

function guardarDevolucionSaldo() {
    const lineas = [...$('devolucionLineas').querySelectorAll('tr')].map(tr => ({
        producto: tr.querySelector('.dev-prod').value, cantidad: num(tr.querySelector('.dev-cant').value), valor: num(tr.querySelector('.dev-valor').value),
    })).filter(l => l.producto || l.cantidad > 0 || l.valor > 0);
    if (!lineas.length || lineas.every(l => !(l.cantidad > 0) && !(l.valor > 0))) { showAlert('Elija el producto y escriba la cantidad o el valor devuelto.', 'warning'); return; }
    if (lineas.some(l => !l.producto)) { showAlert('Elija el producto de cada fila.', 'warning'); return; }
    const total = lineas.reduce((t, l) => t + l.valor, 0);
    if (total > devolucionSaldo.disponible + 0.005) { showAlert(`El valor devuelto (${fmtQ(total)}) pasa del saldo inicial disponible (${fmtQ(devolucionSaldo.disponible)}).`, 'warning'); return; }
    if (!$('devolucionMotivo').value.trim()) { showAlert('Escriba el motivo de la devolución.', 'warning'); $('devolucionMotivo').focus(); return; }
    const conInv = lineas.filter(l => l.cantidad > 0 && unidadDeTipo(maestros.tipos.find(t => t.nombre === l.producto) || {}) !== 'SIN');
    if (!confirm(`¿Registrar la devolución sobre el saldo inicial por ${fmtQ(total)}?\n\n${lineas.map(l => `• ${l.producto}: ${fmt(l.cantidad)} · ${fmtQ(l.valor)}`).join('\n')}\n\n`
        + `${conInv.length ? `Entra al inventario de ${devolucionSaldo.tienda}: ${conInv.map(l => `${fmt(l.cantidad)} de ${l.producto}`).join(', ')}.\n` : ''}Se descuenta ${fmtQ(total)} de lo que debe el cliente.`)) return;
    run(async () => {
        ok(await sb.rpc('registrar_devolucion_saldo', { p_clave: devolucionClave, p_fecha: $('devolucionFecha').value || null,
                                                        p_motivo: $('devolucionMotivo').value.trim(), p_lineas: lineas }));
        devolucionModal.hide();
        showAlert(`Devolución sobre saldo inicial registrada por ${fmtQ(total)}${conInv.length ? ' y la cantidad entró al inventario' : ''}.`, 'success');
        refrescarDevoluciones();
    });
}

function guardarDevolucion() {
    if (devolucionSaldo) { guardarDevolucionSaldo(); return; }
    const lineas = devolucionProductos.map((p, i) => ({
        producto: p.producto,
        cantidad: num(document.querySelector(`#devolucionLineas .dev-cant[data-i="${i}"]`)?.value),
        valor: num(document.querySelector(`#devolucionLineas .dev-valor[data-i="${i}"]`)?.value),
    })).filter(l => l.cantidad > 0 || l.valor > 0);
    if (!lineas.length) { showAlert('Escriba la cantidad o el valor a devolver de al menos un producto.', 'warning'); return; }
    const excede = lineas.find((l, _) => { const p = devolucionProductos.find(x => x.producto === l.producto); return l.cantidad > p.cantDisp + 0.005 || l.valor > p.valorDisp + 0.005; });
    if (excede) { showAlert(`De ${excede.producto} no se puede devolver más de lo vendido (menos lo ya devuelto).`, 'warning'); return; }
    if (!$('devolucionMotivo').value.trim()) { showAlert('Escriba el motivo de la devolución.', 'warning'); $('devolucionMotivo').focus(); return; }
    const total = lineas.reduce((t, l) => t + l.valor, 0);
    if (!confirm(`¿Registrar la devolución por ${fmtQ(total)}?\n\n${lineas.map(l => `• ${l.producto}: ${fmt(l.cantidad)} · ${fmtQ(l.valor)}`).join('\n')}\n\nSe descuenta de lo que debe el cliente y la cantidad vuelve al inventario.`)) return;
    run(async () => {
        ok(await sb.rpc('registrar_devolucion', { p_clave: devolucionClave, p_fecha: $('devolucionFecha').value || null,
                                                  p_motivo: $('devolucionMotivo').value.trim(), p_lineas: lineas }));
        devolucionModal.hide();
        showAlert(`Devolución registrada por ${fmtQ(total)}: se descontó de la cuenta del cliente y la cantidad volvió al inventario.`, 'success');
        refrescarDevoluciones();
    });
}

function eliminarDevolucion(id, reabrir = true) {
    if (!confirm('¿Eliminar esta devolución?\n\nEl cliente vuelve a deber ese valor y la cantidad sale otra vez del inventario.')) return;
    run(async () => {
        ok(await sb.rpc('eliminar_devolucion', { p_id: id }));
        showAlert('Devolución eliminada', 'success');
        devolucionModal.hide();
        refrescarDevoluciones();
        if (reabrir) abrirDevolucion(devolucionClave);
    });
}

function abrirPedido(clave) {
    run(async () => {
        const rows = await lineasPedido(clave);
        if (!rows.length) { showAlert('No se encontró el pedido', 'warning'); return; }
        const h = rows[0];
        $('clientId').dataset.real = h.cliente_id ?? '';
        $('clientId').value = cod(h.cliente_id);
        $('clientDPI').value = h.documento_cliente || '';
        $('clientName').value = h.cliente || '';
        $('clientNIT').value = '';
        setSelectValue('tiendaSelect', h.tienda);
        setSelectValue('vendedorSelect', h.vendedor);
        $('pedidoId').value = h.pedido_id || '';
        $('envio').value = h.envio || '';
        $('envioOriginal').value = clave;
        $('factura').value = h.factura || '';
        $('fechaVentaVista').value = fmtFecha(h.fecha_venta);
        $('formaPago').value = h.forma_pago || 'CREDITO';
        notaFormaPago();
        $('productLines').innerHTML = '';
        rows.forEach(l => addProductLine(l));
        updateSubtotal();
        $('mainActionButton').textContent = 'Actualizar Venta';
        $('deleteOrderButton').classList.remove('d-none');
        $('devolucionButton').classList.remove('d-none');
        $('newSaleButton').classList.remove('d-none');
        new bootstrap.Tab($('registro-tab')).show();
        showAlert(`Pedido ${h.pedido_id || clave} del ${fmtFecha(h.fecha_venta)} abierto para editar`, 'info');
    });
}

// Selecciona un valor aunque ya no exista en Maestros (lo agrega temporalmente)
function setSelectValue(idOElemento, value) {
    const s = typeof idOElemento === 'string' ? $(idOElemento) : idOElemento;
    if (value && ![...s.options].some(o => o.value === value)) {
        // antes de "+ Crear nuevo…", si existe
        s.add(new Option(value, value), [...s.options].find(o => o.value === OPCION_CREAR) ?? null);
    }
    s.value = value || '';
    s.dataset.previo = s.value;
}

// Usuario vinculado a una tienda: queda preseleccionada; para vendedores, fija.
// (La base también la impone al guardar ventas y cargas.)
function aplicarTiendaUsuario() {
    const t = perfil?.tienda;
    const fija = !!t && !esAdmin();
    for (const id of ['tiendaSelect', 'cargaTienda', 'saldoInicialTienda']) {
        if (t && (fija || !$(id).value)) setSelectValue(id, t);
        $(id).disabled = fija;
    }
}

function mostrarTiendaUsuario() {
    $('userTienda').textContent = perfil?.tienda || '';
    $('userTienda').classList.toggle('d-none', !perfil?.tienda);
}

function resetForm() {
    $('saleForm').reset();
    delete $('clientId').dataset.real;
    $('pedidoId').value = '';
    $('envioOriginal').value = '';
    $('clientId').value = '';
    $('productLines').innerHTML = '';
    $('mainActionButton').textContent = 'Registrar Venta';
    $('deleteOrderButton').classList.add('d-none');
    $('devolucionButton').classList.add('d-none');
    $('newSaleButton').classList.add('d-none');
    updateSubtotal();
    aplicarTiendaUsuario();
    notaFormaPago();
}

function deleteOrder() {
    const clave = $('envioOriginal').value;
    if (!clave || !confirm('¿Está seguro de eliminar este pedido?')) return;
    run(async () => {
        const m = ok(await sb.rpc('eliminar_pedido', { p_envio: clave }));
        showAlert(m, 'success');
        resetForm();
    });
}

// ---------------------------------------------------------------- pagos: abono al total del cliente
let clientePago = null, saldoClientePago = 0;

function seleccionarClientePago(c) {
    run(async () => {
        const [resumen, envios, pagosCliente] = await Promise.all([
            sb.from('cartera_clientes').select('*').eq('codigo', c.id).maybeSingle().then(ok),
            sb.rpc('envios_cliente', { p_cliente: c.id }).then(ok),
            fetchAll(() => sb.from('pagos').select('id,fecha_pago,envio,valor_pagado,metodo_pago,boleta,observaciones,comprobante,estado_verificacion,nota_verificacion,creado_por')
                .eq('cliente_id', c.id).order('fecha_pago', { ascending: false }).order('id', { ascending: false })),
        ]);
        const pagosSinEnvio = pagosCliente.filter(p => !(p.envio || '').trim());
        clientePago = c;
        saldoClientePago = num(resumen?.saldo);
        $('pagoInfoCodigo').textContent = cod(c.id);
        $('pagoInfoNombre').textContent = c.nombre;
        $('pagoInfoDoc').textContent = [c.dpi && `DPI ${c.dpi}`, c.nit && `NIT ${c.nit}`, c.telefono && `Tel. ${c.telefono}`].filter(Boolean).join(' · ');
        $('pagoInfoVentas').textContent = fmt(resumen?.total_ventas);
        $('pagoInfoPagos').textContent = fmt(resumen?.total_pagos);
        $('pagoInfoSaldo').textContent = fmt(saldoClientePago);
        $('pagoCliente').value = `${c.id} · ${c.nombre}`;

        enviosPago = envios;
        // Pagos antiguos que no quedaron aplicados a ningún envío
        const aFavor = pagosSinEnvio.reduce((s, p) => s + num(p.valor_pagado), 0);
        $('pagoSaldoFavor').textContent = aFavor > 0.005 ? `Saldo a favor (pagos sin envío): ${fmtQ(aFavor)}` : '';
        $('pagoSaldoFavor').classList.toggle('d-none', aFavor <= 0.005);
        $('pagoRepartir').value = '';
        $('pagoEnviosBody').innerHTML = '';   // abonos del cliente anterior no se conservan
        renderEnviosPago();
        renderPagosCliente(pagosCliente);
        $('pagoClienteInfo').classList.remove('d-none');
        mostrarNuevoSaldo();
    });
}

// Pagos ya registrados del cliente; el dueño del cliente o el admin pueden moverlos de envío
let pagosClienteLista = [], pagoMoviendo = null, moverPagoModal;
function renderPagosCliente(lista) {
    pagosClienteLista = lista;
    const puedeMover = esAdmin() || clientePago?.creado_por === perfil?.id;
    $('pagoHistorialCuenta').textContent = `(${lista.length})`;
    $('pagoHistorialBody').innerHTML = lista.map(p => `<tr><td>${fmtFecha(p.fecha_pago)}</td><td class="fw-semibold">${esc(p.envio || '(sin envío)')}</td>
        <td class="num">${fmtQ(p.valor_pagado)}</td><td>${esc(p.metodo_pago)}</td><td>${esc(p.boleta)}</td>
        <td class="small text-muted">${esc(p.observaciones)}</td>
        <td>${(p.observaciones || '').startsWith('Venta en efectivo') ? '<span class="small text-muted">Efectivo</span>' : badgeVerif(p.estado_verificacion)}
            ${p.nota_verificacion ? `<div class="small text-muted">${esc(p.nota_verificacion)}</div>` : ''}
            ${p.comprobante && (esAdmin() || p.creado_por === perfil.id) ? `<button type="button" class="btn btn-link btn-sm p-0 ver-comprobante" data-ruta="${esc(p.comprobante)}"><i class="bi bi-paperclip"></i> Ver</button>` : ''}</td>
        <td class="text-end">${puedeMover && !(p.observaciones || '').startsWith('Venta en efectivo') ? `<button type="button" class="btn btn-outline-secondary btn-sm mover-pago" data-id="${p.id}">Mover</button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="8" class="text-muted">El cliente no tiene pagos registrados.</td></tr>';
}

function abrirMoverPago(id) {
    pagoMoviendo = pagosClienteLista.find(p => p.id === id);
    if (!pagoMoviendo) return;
    const destinos = enviosPago.filter(e => e.envio !== (pagoMoviendo.envio || '').trim() && num(e.saldo) > 0.005);
    if (!destinos.length) { showAlert('El cliente no tiene otro envío con saldo pendiente al cual mover este pago.', 'warning'); return; }
    $('moverPagoInfo').innerHTML = `Pago del <strong>${fmtFecha(pagoMoviendo.fecha_pago)}</strong> por <strong>${fmtQ(pagoMoviendo.valor_pagado)}</strong>`
        + ` (${esc(pagoMoviendo.metodo_pago || '')}${pagoMoviendo.boleta ? `, boleta ${esc(pagoMoviendo.boleta)}` : ''}), hoy aplicado al envío <strong>${esc(pagoMoviendo.envio || '(sin envío)')}</strong>.`;
    $('moverPagoEnvio').innerHTML = destinos.map(e => `<option value="${esc(e.envio)}" data-saldo="${num(e.saldo)}">Envío ${esc(e.envio)} · debe ${fmtQ(e.saldo)}</option>`).join('');
    sugerirValorMover();
    moverPagoModal.show();
}

function sugerirValorMover() {
    const saldo = num($('moverPagoEnvio').selectedOptions[0]?.dataset.saldo);
    const max = Math.min(num(pagoMoviendo.valor_pagado), saldo);
    $('moverPagoValor').value = max.toFixed(2);
    $('moverPagoValor').max = max.toFixed(2);
}

function guardarMoverPago() {
    if (!$('moverPagoValor').checkValidity()) { $('moverPagoValor').reportValidity(); return; }
    const envio = $('moverPagoEnvio').value, valor = num($('moverPagoValor').value);
    run(async () => {
        ok(await sb.rpc('mover_pago', { p_pago: pagoMoviendo.id, p_envio: envio, p_valor: valor }));
        moverPagoModal.hide();
        showAlert(`${fmtQ(valor)} del pago del ${fmtFecha(pagoMoviendo.fecha_pago)} pasaron al envío ${envio}`, 'success');
        seleccionarClientePago(clientePago);
        $('pagoHistorialBox').open = true;
    });
}

// Envíos del cliente con un campo para abonar a cada uno (los pagados se ocultan salvo que se pidan)
let enviosPago = [];
function renderEnviosPago() {
    const previos = Object.fromEntries([...document.querySelectorAll('#pagoEnviosBody .abono-envio')].map(i => [i.dataset.envio, i.value]));
    const verPagados = $('pagoVerPagados').checked;
    const lista = enviosPago.filter(x => verPagados || num(x.saldo) > 0.005);
    $('pagoEnviosBody').innerHTML = lista.map(x => {
        const debe = num(x.saldo) > 0.005;
        return `<tr class="${debe ? '' : 'text-muted'}"><td>${fmtFecha(x.fecha)}</td><td class="fw-semibold">${esc(x.envio)}</td>
            <td class="num">${fmt(x.venta)}</td><td class="num">${fmt(x.pagado)}</td><td class="num fw-semibold">${fmt(x.saldo)}</td>
            <td class="num">${debe ? `<input type="number" class="form-control form-control-sm text-end abono-envio" data-envio="${esc(x.envio)}" data-saldo="${num(x.saldo)}"
                step="0.01" min="0" max="${num(x.saldo).toFixed(2)}" value="${esc(previos[x.envio] ?? '')}" aria-label="Abono al envío ${esc(x.envio)}">` : '<span class="small">Pagado</span>'}</td>
            <td>${debe ? `<button type="button" class="btn btn-outline-secondary btn-sm abono-todo" title="Pagar el saldo completo">Todo</button>` : ''}</td></tr>`;
    }).join('') || `<tr><td colspan="7" class="text-muted">${enviosPago.length ? 'El cliente no tiene envíos con saldo pendiente.' : 'El cliente no tiene compras registradas.'}</td></tr>`;
    mostrarNuevoSaldo();
}

const abonosPago = () => [...document.querySelectorAll('#pagoEnviosBody .abono-envio')]
    .map(i => ({ envio: i.dataset.envio, saldo: num(i.dataset.saldo), valor: Math.round(num(i.value) * 100) / 100 }))
    .filter(a => a.valor > 0);

// Reparte el valor recibido desde el envío más antiguo
function repartirPago() {
    let resta = num($('pagoRepartir').value);
    if (resta <= 0) { $('pagoRepartir').focus(); return; }
    document.querySelectorAll('#pagoEnviosBody .abono-envio').forEach(i => {
        const aplica = Math.min(resta, num(i.dataset.saldo));
        i.value = aplica > 0.005 ? aplica.toFixed(2) : '';
        resta = Math.round((resta - aplica) * 100) / 100;
    });
    mostrarNuevoSaldo();
    if (resta > 0.005) showAlert(`El valor recibido supera lo que debe el cliente por ${fmtQ(resta)}. Solo se puede aplicar hasta el saldo de sus envíos.`, 'warning');
}

function mostrarNuevoSaldo() {
    const total = abonosPago().reduce((s, a) => s + a.valor, 0);
    $('pagoTotal').textContent = fmtQ(total);
    $('pagoNuevoSaldo').textContent = total > 0 ? `Después de este pago el cliente debe: ${fmtQ(saldoClientePago - total)}` : '';
}

function handlePaymentSubmit(e) {
    e.preventDefault();
    if (!clientePago) { showAlert('Busque primero al cliente', 'warning'); return; }
    const abonos = abonosPago();
    if (!abonos.length) { showAlert('Escriba cuánto se abona a cada envío (al menos uno).', 'warning'); return; }
    const excedido = abonos.find(a => a.valor > a.saldo + 0.005);
    if (excedido) { showAlert(`El abono al envío ${excedido.envio} (${fmtQ(excedido.valor)}) es mayor que su saldo (${fmtQ(excedido.saldo)}).`, 'warning'); return; }
    const valor = abonos.reduce((s, a) => s + a.valor, 0);
    const archivo = $('pagoComprobante').files[0];
    if (archivo && archivo.size > 10 * 1024 * 1024) { showAlert('El comprobante pesa más de 10 MB.', 'warning'); return; }
    const comun = {
        cliente_id: clientePago.id,
        fecha_pago: $('fechaPago').value,
        metodo_pago: $('metodoPago').value,
        boleta: $('boleta').value.trim() || null,
        observaciones: $('pagoObservaciones').value.trim() || null,
        recibo: crypto.randomUUID(),   // agrupa las partes del mismo pago para verificarlo una vez
    };
    run(async () => {
        if (archivo) comun.comprobante = await subirComprobante(archivo);
        // Un registro por envío (todos se guardan juntos o ninguno)
        const filas = abonos.map(a => ({ ...comun, envio: a.envio, valor_pagado: a.valor }));
        ok(await sb.from('pagos').insert(filas));
        const detalle = abonos.map(a => `${a.envio}: ${fmtQ(a.valor)}`).join(' · ');
        showAlert(`Pago de ${fmtQ(valor)} (${comun.metodo_pago}, ${fmtFecha(comun.fecha_pago)}) registrado a ${clientePago.nombre} → ${detalle}. Nuevo saldo: ${fmtQ(saldoClientePago - valor)}${comun.comprobante ? ' · comprobante adjuntado' : ''}`
            + (!esAdmin() && String(comun.metodo_pago).toUpperCase() === 'EFECTIVO' ? '. El efectivo entra a su caja menor cuando el administrador lo apruebe.' : ''), 'success');
        actualizarBadgeVerificacion();
        $('paymentForm').reset();
        $('fechaPago').value = hoyISO();
        seleccionarClientePago(clientePago);
    });
}

// ---------------------------------------------------------------- pagos recibidos (liquidación)
function loadRecibidos() {
    run(async () => {
        const desde = $('recDesde').value, hasta = $('recHasta').value, sinCliente = $('recSinCliente').checked;
        recibidosFilas = await fetchAll(() => {
            let q = sb.from('pagos_detalle').select('*');
            if (desde) q = q.gte('fecha_pago', desde);
            if (hasta) q = q.lte('fecha_pago', hasta);
            if (sinCliente) q = q.is('cliente_id', null);
            return q.order('fecha_pago', { ascending: false }).order('id', { ascending: false });
        });
        ordenarPorCodigo(recibidosFilas, 'cliente_id');
        const repoblarUnicos = (id, valores, placeholder) => {
            const v = $(id).value;
            populateDropdown(id, [...new Set(valores.filter(Boolean))].sort(), placeholder);
            $(id).value = v;
        };
        repoblarUnicos('recMetodo', recibidosFilas.map(r => r.metodo_pago), 'Todos');
        repoblarUnicos('recUsuario', recibidosFilas.map(r => r.registrado_por), 'Todos');
        renderRecibidos();
    });
}

function recibidosFiltrados() {
    const m = $('recMetodo').value, u = $('recUsuario').value, c = norm($('recCliente').value);
    return recibidosFilas.filter(r => (!m || r.metodo_pago === m) && (!u || r.registrado_por === u)
        && (!c || coincideCodigo(r.cliente_id, c) || norm(r.cliente).includes(c)));
}

function renderRecibidos() {
    const d = recibidosFiltrados();
    const total = d.reduce((s, r) => s + num(r.valor_pagado), 0);
    const agrupar = campo => {
        const g = {};
        d.forEach(r => { const k = r[campo] || '(sin dato)'; (g[k] ??= { n: 0, t: 0 }); g[k].n++; g[k].t += num(r.valor_pagado); });
        return Object.entries(g).sort((a, b) => b[1].t - a[1].t)
            .map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.n}</td><td class="num fw-semibold">${fmtQ(v.t)}</td></tr>`).join('')
            + `<tr class="table-light"><td>Total</td><td class="num">${d.length}</td><td class="num fw-semibold">${fmtQ(total)}</td></tr>`;
    };
    $('recPorMetodo').innerHTML = agrupar('metodo_pago');
    $('recPorUsuario').innerHTML = agrupar('registrado_por');
    $('recibidosTableBody').innerHTML = d.slice(0, 1000).map(r => `<tr>
        <td>${fmtFecha(r.fecha_pago)}</td><td class="num">${esc(cod(r.cliente_id))}</td><td>${esc(r.cliente)}</td><td>${esc(r.metodo_pago)}</td>
        <td class="num">${fmtQ(r.valor_pagado)}</td><td>${esc(r.boleta)}</td><td>${esc(r.envio)}</td><td>${esc(r.registrado_por)}</td>
        <td>${!r.cliente_id && esAdmin() ? `<button type="button" class="btn btn-outline-secondary btn-sm asignar-pago" data-id="${r.id}">Asignar cliente</button>` : ''}</td></tr>`).join('');
    $('recTotal').textContent = fmtQ(total);
    $('recInfo').textContent = `${d.length} pagos` + (d.length > 1000 ? ' (se muestran 1000; el Excel incluye todos)' : '');
}

function exportRecibidos() {
    exportarExcel('Pagos_recibidos', 'Pagos recibidos', recibidosFiltrados().map(r => ({
        'Fecha pago': aFecha(r.fecha_pago), 'Código cliente': cod(r.cliente_id), 'Cliente': r.cliente,
        'Método de pago': r.metodo_pago, 'Valor': num(r.valor_pagado), 'Boleta': r.boleta, 'Envío': r.envio,
        'Registrado por': r.registrado_por, 'Observaciones': r.observaciones,
    })));
}

let pagoPorAsignar = null;
function abrirAsignarCliente(id) {
    pagoPorAsignar = recibidosFilas.find(r => r.id === id);
    $('asignarPagoInfo').textContent = `Pago de ${fmtQ(pagoPorAsignar.valor_pagado)} del ${fmtFecha(pagoPorAsignar.fecha_pago)}` +
        (pagoPorAsignar.envio ? ` · escrito en ENVÍO: "${pagoPorAsignar.envio}"` : '');
    $('asignarCliente').value = pagoPorAsignar.envio || '';
    asignarClienteModal.show();
}

function asignarClienteAPago(c) {
    if (!pagoPorAsignar || !confirm(`¿Asignar el pago de ${fmtQ(pagoPorAsignar.valor_pagado)} a ${c.nombre} (código ${c.id})?`)) return;
    run(async () => {
        ok(await sb.from('pagos').update({ cliente_id: c.id }).eq('id', pagoPorAsignar.id));
        asignarClienteModal.hide();
        showAlert(`Pago asignado a ${c.nombre}`, 'success');
        loadRecibidos();
    });
}

// ---------------------------------------------------------------- histórico
// ---------------------------------------------------------------- mis comisiones (vendedor)
function cargarMisComisiones() {
    run(async () => {
        const hoy = hoyISO(), [y, m] = hoy.split('-').map(Number);
        const desde = new Date(Date.UTC(y, m - 12, 1)).toISOString().slice(0, 10);
        const [vend, filas] = await Promise.all([
            sb.rpc('mi_vendedor').then(ok),
            sb.rpc('mis_comisiones', { p_desde: desde, p_hasta: hoy }).then(ok),
        ]);
        $('misComSinVinculo').classList.toggle('d-none', !!vend);
        $('misComContenido').classList.toggle('d-none', !vend);
        $('misComVendedor').textContent = vend ? `· ${vend}` : '';
        if (!vend) return;
        const lista = filas.map(r => ({ ...r, mes: String(r.mes).slice(0, 10) }));
        const actual = lista.find(r => r.mes === hoy.slice(0, 7) + '-01');
        $('misComMes').textContent = nombreMes(hoy.slice(0, 7) + '-01');
        $('misComActual').textContent = fmtQ(actual?.comision);
        $('misComCumpl').textContent = actual?.cumplimiento != null ? fmtPct(actual.cumplimiento) : '—';
        $('misComCumplSub').textContent = actual
            ? (actual.esquema && actual.esquema !== 'FIJO' && num(actual.meta) === 0 ? `Cobrado ${fmtQ(actual.cobrado ?? actual.ventas_q)} (meta de grupo)` : `Cobrado ${fmtQ(actual.cobrado ?? actual.ventas_q)} de una meta de ${fmtQ(actual.meta)}`) : 'Sin cobros este mes';
        const det = actual?.detalle || [];
        $('misComTramo').textContent = det.length > 1 ? det.map(d => fmtPct(d.pct)).join(' + ') : actual?.comision_pct != null ? fmtPct(actual.comision_pct) : '—';
        $('misComTramoSub').innerHTML = det.length > 1
            ? det.map(d => `${esc(d.esquema)}: ${d.precio != null || d.cumplimiento == null ? `cobrado ${fmtQ(d.ventas)} × ${fmtPct(d.pct)}` : `cumplimiento ${d.cumplimiento != null ? fmtPct(d.cumplimiento) : '—'}`} → ${fmtQ(d.comision)}`).join('<br>')
            : actual?.esquema ? esc(actual.esquema === 'FIJO' ? 'Comisión fija' : `Esquema ${actual.esquema}`) + (actual.precio_gramo != null ? ` · precio promedio del mes ${fmtQ(actual.precio_gramo)}/g` : '') : '';
        const conDatos = lista.filter(r => num(r.ventas_q) > 0 || num(r.cobrado) > 0 || num(r.comision) > 0 || r.mes === hoy.slice(0, 7) + '-01');
        $('misComBody').innerHTML = conDatos.map(r => `<tr${r === actual ? ' class="fw-semibold"' : ''}>
            <td>${nombreMes(r.mes)}${r === actual ? ' <span class="badge text-bg-warning">en curso</span>' : ''}</td>
            <td class="num">${fmtQ(r.cobrado ?? r.ventas_q)}</td><td class="num">${num(r.meta) > 0 ? fmtQ(r.meta) : '—'}</td>
            <td class="num">${(r.detalle || [])[0]?.precio != null && (r.detalle || []).length === 1 ? `desde ${fmtQ(r.detalle[0].precio)}/g` : r.cumplimiento != null ? fmtPct(r.cumplimiento) : '—'}</td><td class="num">${r.comision_pct != null ? fmtPct(r.comision_pct) : '—'}</td>
            <td class="num fw-semibold">${fmtQ(r.comision)}</td></tr>`
            + ((r.detalle || []).length > 1 ? r.detalle.map(d => `<tr class="small text-muted"><td class="ps-4">↳ ${esc(d.esquema)}</td>
                <td class="num">${fmtQ(d.ventas)}</td><td class="num">${num(d.meta) > 0 ? fmtQ(d.meta) : '—'}</td>
                <td class="num">${d.precio != null ? `desde ${fmtQ(d.precio)}/g` : d.cumplimiento != null ? fmtPct(d.cumplimiento) : '—'}</td><td class="num">${fmtPct(d.pct)}</td><td class="num">${fmtQ(d.comision)}</td></tr>`).join('') : '')).join('')
            || '<tr><td colspan="6" class="text-muted">Todavía no tiene ventas en los últimos 12 meses.</td></tr>';
    });
}

function loadHistoryData() {
    run(async () => {
        const d = await fetchAll(() => sb.from('ventas')
            .select('id,pedido_id,fecha_venta,tienda,vendedor,cliente_id,cliente,tipo,producto,cantidad,valor_unitario,valor_total')
            .order('fecha_venta', { ascending: false })
            .order('id', { ascending: false }));
        fullHistoryData = ordenarPorCodigo(d.filter(r => (r.cliente || r.producto) && r.producto !== 'SALDO INICIAL'), 'cliente_id');
        filterHistory();
    });
}

function renderHistoryTable(d) {
    $('historicoTableBody').innerHTML = d.slice(0, 2000).map(r => `<tr><td>${fmtFecha(r.fecha_venta)}</td><td>${esc(r.pedido_id)}</td><td>${esc(r.tienda)}</td><td>${esc(r.vendedor)}</td><td class="num">${esc(cod(r.cliente_id))}</td><td>${esc(r.cliente)}</td><td>${esc(r.tipo || r.producto)}</td><td class="num">${esc(r.cantidad)}</td><td class="num">${fmtQ(r.valor_unitario)}</td><td class="num">${fmtQ(r.valor_total)}</td></tr>`).join('');
    $('rowCount').textContent = d.length + (d.length > 2000 ? ' (se muestran 2000; el Excel incluye todos)' : '');
}

function historicoFiltrado() {
    const c = norm($('filterCliente').value), t = $('filterTienda').value, tp = $('filterTipo').value, p = $('filterProducto').value;
    return fullHistoryData.filter(r =>
        (!c || coincideCodigo(r.cliente_id, c) || norm(r.cliente).includes(c)) &&
        (!t || r.tienda === t) && (!tp || r.tipo === tp) && (!p || r.producto === p));
}
const filterHistory = () => renderHistoryTable(historicoFiltrado());

function exportHistorico() {
    exportarExcel('Historico_ventas', 'Histórico', historicoFiltrado().map(r => ({
        'Fecha': aFecha(r.fecha_venta), 'Pedido': r.pedido_id, 'Tienda': r.tienda, 'Vendedor': r.vendedor,
        'Código cliente': cod(r.cliente_id), 'Cliente': r.cliente, 'Tipo': r.tipo || r.producto,
        'Cantidad': r.cantidad, 'Valor unitario': r.valor_unitario, 'Valor total': r.valor_total,
    })));
}

// ---------------------------------------------------------------- cartera: filtros comunes (bodega y vendedor)
const filtroCartera = () => ({ bodega: $('carBodega').value, vendedor: veEquipo() ? $('carVendedor').value : '' });
let vendedorDeCliente = {};   // código de cliente -> dueño

// Vendedores que puede elegir: el admin, todos; el supervisor, él y su equipo
function prepararVendedoresCartera() {
    if (!veEquipo()) return;
    const v = $('carVendedor').value;
    const lista = perfiles.filter(p => p.activo && (esAdmin() || p.id === perfil.id || p.supervisor_id === perfil.id));
    $('carVendedor').innerHTML = `<option value="">${esAdmin() ? 'Todos' : 'Todo mi equipo'}</option>`
        + lista.map(p => `<option value="${p.id}">${esc(p.nombre || p.usuario)}${p.id === perfil.id ? ' (yo)' : ''}</option>`).join('');
    $('carVendedor').value = v;
}

function loadCartera() {
    run(async () => {
        const [saldos, detalle] = await Promise.all([
            fetchAll(() => sb.from('cartera_clientes').select('*').order('codigo')),
            fetchAll(() => sb.from('cartera_detalle').select('*').order('fecha_venta', { ascending: false }).order('envio')),
            veEquipo() && !perfiles.length ? cargarPerfiles() : null,
        ]);
        fullSaldosData = saldos;
        fullCarteraDetalleData = detalle;
        vendedorDeCliente = Object.fromEntries(saldos.map(r => [r.codigo, r.vendedor_id]));
        saldos.forEach(r => recordarConsecutivo({ id: r.codigo, consecutivo: r.consecutivo }));
        ordenarPorCodigo(fullSaldosData, 'codigo');
        ordenarPorCodigo(fullCarteraDetalleData, 'cliente_id');
        prepararVendedoresCartera();
        aplicarFiltrosCartera();
    });
}

function aplicarFiltrosCartera() {
    const { bodega, vendedor } = filtroCartera();
    const vend = vendedor ? $('carVendedor').selectedOptions[0].textContent : '';
    $('carFiltroNota').textContent = !bodega && !vendedor ? 'Aplica a Saldos por cliente, Estado de cuenta (búsqueda) y Por envío.'
        : [vend && `Clientes de ${vend}`, bodega && `Saldos de los envíos de ${bodega}`].filter(Boolean).join(' · ');
    filterSaldos();
    filterCarteraDetalle();
}

// ¿El cliente cumple los filtros de cartera? (para la búsqueda del estado de cuenta)
function clienteEnFiltroCartera(c) {
    const { bodega, vendedor } = filtroCartera();
    if (vendedor && c.creado_por !== vendedor) return false;
    if (bodega && fullCarteraDetalleData.length && !fullCarteraDetalleData.some(r => r.cliente_id === c.id && r.tienda === bodega)) return false;
    return true;
}

// ---------------------------------------------------------------- cartera: saldos por cliente
// Con bodega elegida, compras, pagos y saldo son los de los envíos de esa bodega
function saldosFiltrados() {
    const q = norm($('filterSaldos').value), deudores = $('saldosSoloDeudores').checked;
    const { bodega, vendedor } = filtroCartera();
    let base = vendedor ? fullSaldosData.filter(r => r.vendedor_id === vendedor) : fullSaldosData;
    if (bodega) {
        const porCliente = {};
        fullCarteraDetalleData.filter(r => r.tienda === bodega && r.cliente_id != null).forEach(r => {
            const x = porCliente[r.cliente_id] ??= { ventas: 0, pagos: 0, saldo: 0 };
            x.ventas += num(r.valor_venta); x.pagos += num(r.valor_pago); x.saldo += num(r.cartera);
        });
        base = base.filter(r => porCliente[r.codigo]).map(r => ({ ...r,
            total_ventas: porCliente[r.codigo].ventas, total_pagos: porCliente[r.codigo].pagos, saldo: porCliente[r.codigo].saldo }));
    }
    return base.filter(r => (!deudores || num(r.saldo) > 0.005) &&
        (!q || coincideCodigo(r.codigo, q) || [r.nombre, r.dpi, r.nit, veEquipo() ? r.vendedor : ''].some(v => norm(v).includes(q))));
}

function filterSaldos() {
    const d = saldosFiltrados();
    $('saldosTableBody').innerHTML = d.map(r => `<tr data-codigo="${r.codigo}" style="cursor:pointer">
        <td class="num fw-semibold">${cod(r.codigo)}</td><td>${esc(r.nombre)}</td>${veEquipo() ? `<td>${esc(r.vendedor || '—')}</td>` : ''}<td>${esc(r.dpi || r.nit)}</td><td>${esc(r.telefono)}</td>
        <td class="num">${fmtQ(r.total_ventas)}</td><td class="num">${fmtQ(r.total_pagos)}</td>
        <td class="num fw-semibold ${num(r.saldo) < 0 ? 'saldo-negativo' : ''}">${fmtQ(r.saldo)}</td>
        <td>${fmtFecha(r.ultima_venta)}</td><td>${fmtFecha(r.ultimo_pago)}</td></tr>`).join('');
    const sum = k => d.reduce((s, r) => s + num(r[k]), 0);
    $('saldosVentas').textContent = fmtQ(sum('total_ventas'));
    $('saldosPagos').textContent = fmtQ(sum('total_pagos'));
    $('saldosSaldo').textContent = fmtQ(sum('saldo'));
    $('saldosRowCount').textContent = d.length;
}

function exportSaldos() {
    exportarExcel('Saldos_clientes', 'Saldos por cliente', saldosFiltrados().map(r => ({
        'Código cliente': cod(r.codigo), 'Cliente': r.nombre, ...(veEquipo() ? { 'Vendedor': r.vendedor } : {}), 'DPI': r.dpi, 'NIT': r.nit, 'Teléfono': r.telefono,
        'Compras': num(r.total_ventas), 'Pagos': num(r.total_pagos), 'Saldo': num(r.saldo),
        'Última venta': aFecha(r.ultima_venta), 'Último pago': aFecha(r.ultimo_pago),
    })));
}

// ---------------------------------------------------------------- cartera: estado de cuenta
let clienteEstado = null;

function verEstadoCuenta(codigo) {
    new bootstrap.Tab($('pills-estado-tab')).show();
    cargarEstadoCuenta(codigo);
}

function cargarEstadoCuenta(codigo) {
    run(async () => {
        const [c, movs] = await Promise.all([
            sb.from('clientes').select('*').eq('id', codigo).maybeSingle().then(ok),
            fetchAll(() => sb.from('estado_cuenta').select('*').eq('cliente_id', codigo)
                .order('fecha').order('movimiento', { ascending: false }).order('ref_id')),
        ]);
        if (!c) { showAlert('Cliente no encontrado', 'warning'); return; }
        clienteEstado = c;
        let saldo = 0;
        estadoCuentaFilas = movs.map(m => ({ ...m, saldo: saldo += num(m.cargo) - num(m.abono) }));
        recordarConsecutivo(c);
        $('ecCodigo').textContent = cod(c.id);
        $('ecNombre').textContent = c.nombre;
        $('ecSaldo').textContent = fmt(saldo);
        $('ecCliente').value = `${c.id} · ${c.nombre}`;
        $('ecTableBody').innerHTML = estadoCuentaFilas.map(m => `<tr>
            <td>${fmtFecha(m.fecha)}</td><td>${esc(m.movimiento)}</td><td>${esc(m.detalle)}</td><td>${esc(m.metodo_pago)}</td>
            <td class="num">${num(m.cargo) ? fmt(m.cargo) : ''}</td><td class="num">${num(m.abono) ? fmt(m.abono) : ''}</td>
            <td class="num fw-semibold ${m.saldo < 0 ? 'saldo-negativo' : ''}">${fmt(m.saldo)}</td></tr>`).join('')
            || '<tr><td colspan="7" class="text-muted">Sin movimientos</td></tr>';
        $('ecContenido').classList.remove('d-none');
    });
}

function exportEstadoCuenta() {
    if (!clienteEstado) { showAlert('Busque primero un cliente', 'warning'); return; }
    exportarExcel(`Estado_cuenta_${clienteEstado.id}`, 'Estado de cuenta', estadoCuentaFilas.map(m => ({
        'Código cliente': cod(clienteEstado.id), 'Cliente': clienteEstado.nombre, 'Fecha': aFecha(m.fecha),
        'Movimiento': m.movimiento, 'Detalle': m.detalle, 'Método de pago': m.metodo_pago,
        'Cargo': num(m.cargo), 'Abono': num(m.abono), 'Saldo': m.saldo,
    })));
}

// ---------------------------------------------------------------- cartera: por envío

function renderCarteraDetalleTable(d) {
    $('carteraDetalleTableBody').innerHTML = d.map(r => `<tr><td>${fmtFecha(r.fecha_venta)}</td><td>${esc(r.tienda)}</td><td class="num fw-semibold">${esc(cod(r.cliente_id))}</td><td>${esc(r.cliente)}</td>${veEquipo() ? `<td>${esc(r.vendedor || '—')}</td>` : ''}<td>${esc(r.envio)}</td><td class="num">${fmtQ(r.valor_venta)}</td><td class="num">${fmtQ(r.valor_pago)}</td><td class="num ${num(r.cartera) < 0 ? 'saldo-negativo' : ''}">${fmtQ(r.cartera)}</td></tr>`).join('');
    const sum = k => d.reduce((s, r) => s + num(r[k]), 0);
    $('carteraDetalleVenta').textContent = fmtQ(sum('valor_venta'));
    $('carteraDetallePago').textContent = fmtQ(sum('valor_pago'));
    $('carteraDetalleSaldo').textContent = fmtQ(sum('cartera'));
}

function carteraDetalleFiltrada() {
    const { bodega, vendedor } = filtroCartera();
    const c = norm($('filterCarteraDetalleCliente').value), e = norm($('filterCarteraDetalleEnvio').value);
    return fullCarteraDetalleData.filter(r =>
        (!bodega || r.tienda === bodega) && (!vendedor || vendedorDeCliente[r.cliente_id] === vendedor)
        && (!c || coincideCodigo(r.cliente_id, c) || norm(r.cliente).includes(c)) && norm(r.envio).includes(e));
}
const filterCarteraDetalle = () => renderCarteraDetalleTable(carteraDetalleFiltrada());

function exportCarteraDetalle() {
    exportarExcel('Cartera_por_envio', 'Cartera por envío', carteraDetalleFiltrada().map(r => ({
        'Fecha venta': aFecha(r.fecha_venta), 'Tienda': r.tienda, 'Código cliente': cod(r.cliente_id), 'Cliente': r.cliente,
        ...(veEquipo() ? { 'Vendedor': r.vendedor } : {}), 'Envío': r.envio,
        'Valor venta': r.valor_venta, 'Valor pago': r.valor_pago, 'Cartera': r.cartera,
    })));
}

// ---------------------------------------------------------------- inventario: referencias
// Carga el catálogo de referencias y actualiza todas las listas que lo usan
async function cargarReferencias() {
    referencias = ok(await sb.from('productos').select('*').order('orden').order('nombre'));
    dropdownData.productos = referencias.filter(r => r.activo).map(r => r.nombre);
    repoblar('cargaProducto', tiposConInventario(), 'Seleccione Tipo...');
    repoblar('trasladoProducto', tiposConInventario(), 'Seleccione...');
}

function loadReferencias() {
    run(async () => {
        const [, inv] = await Promise.all([cargarReferencias(), sb.from('inventario').select('kp,saldo').then(ok)]);
        const saldos = {};
        inv.forEach(r => saldos[r.kp] = (saldos[r.kp] || 0) + num(r.saldo));
        referencias.forEach(r => r.saldo_total = r.controla_inventario ? saldos[r.nombre.trim().toUpperCase()] ?? 0 : null);
        renderReferencias();
    });
}

function referenciasFiltradas() {
    const q = norm($('filterReferencias').value);
    return referencias.filter(r => !q || [r.nombre, r.codigo, r.tipo].some(v => norm(v).includes(q)));
}

function renderReferencias() {
    const si = v => v ? '<i class="bi bi-check-lg"></i>' : '<span class="text-muted">No</span>';
    $('referenciasTableBody').innerHTML = referenciasFiltradas().map(r => `<tr class="${r.activo ? '' : 'text-muted'}"><td>${esc(r.codigo)}</td><td>${esc(r.nombre)}</td><td>${r.tipo ? esc(r.tipo) : '<span class="badge text-bg-danger">Sin tipo</span>'}</td><td>${esc(r.unidad)}</td><td>${si(r.controla_inventario)}</td><td>${si(r.activo)}</td><td class="num ${num(r.saldo_total) < 0 ? 'saldo-negativo' : ''}">${r.saldo_total == null ? '' : fmt(r.saldo_total)}</td><td><button type="button" class="btn btn-outline-secondary btn-sm edit-ref" data-nombre="${esc(r.nombre)}" title="Editar"><i class="bi bi-pencil"></i></button></td></tr>`).join('');
}

// destino = lista que debe quedar con la referencia nueva seleccionada
let referenciaDestino = null;
function abrirModalReferencia(r = null, destino = null) {
    referenciaDestino = destino;
    $('referenciaForm').reset();
    $('refEditando').value = r ? r.nombre : '';
    $('referenciaModalTitle').textContent = r ? 'Editar Referencia' : 'Nueva Referencia';
    $('refNombre').value = r?.nombre ?? '';
    $('refNombre').readOnly = !!r;  // las ventas guardan el nombre: no se renombra
    $('refCodigo').value = r?.codigo ?? '';
    setSelectValue('refTipo', r?.tipo ?? '');
    $('refUnidad').value = r?.unidad ?? 'GRAMOS';
    $('refControla').checked = r ? r.controla_inventario : true;
    $('refActivo').checked = r ? r.activo : true;
    referenciaModal.show();
}

function guardarReferencia() {
    const editando = $('refEditando').value;
    const d = {
        codigo: $('refCodigo').value.trim().toUpperCase() || null,
        tipo: $('refTipo').value || null,
        unidad: $('refUnidad').value,
        controla_inventario: $('refControla').checked,
        activo: $('refActivo').checked,
    };
    const nombre = $('refNombre').value.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!nombre) { $('refNombre').reportValidity(); return; }
    if (!d.tipo) { $('refTipo').reportValidity(); return; }
    run(async () => {
        if (editando) {
            ok(await sb.from('productos').update(d).eq('nombre', editando));
        } else {
            if (referencias.some(r => norm(r.nombre) === norm(nombre))) throw new Error(`La referencia "${nombre}" ya existe.`);
            const orden = Math.max(0, ...referencias.map(r => r.orden || 0)) + 1;
            ok(await sb.from('productos').insert({ nombre, orden, ...d }));
        }
        referenciaModal.hide();
        await cargarReferencias();
        if (!editando && referenciaDestino) seleccionarCreado(referenciaDestino, nombre);
        if ($('pills-referencias-tab').classList.contains('active')) loadReferencias();
        showAlert(editando ? 'Referencia actualizada' : `Referencia "${nombre}" creada`, 'success');
    });
}

function exportReferencias() {
    exportarExcel('Referencias', 'Referencias', referenciasFiltradas().map(r => ({
        'Código': r.codigo, 'Referencia': r.nombre, 'Tipo': r.tipo, 'Unidad': r.unidad,
        'Controla inventario': r.controla_inventario ? 'SI' : 'NO', 'Activa': r.activo ? 'SI' : 'NO', 'Saldo total': r.saldo_total,
    })));
}

// ---------------------------------------------------------------- inventario: cargas
function loadCargas() {
    run(async () => {
        cargasFilas = await fetchAll(() => sb.from('ingresos_inventario').select('*').order('fecha', { ascending: false }).order('id', { ascending: false }));
        const repoblarUnicos = (id, valores, placeholder) => {
            const v = $(id).value;
            populateDropdown(id, [...new Set(valores.filter(Boolean))].sort(), placeholder);
            $(id).value = v;
        };
        repoblarUnicos('filterCargasTienda', cargasFilas.map(r => r.tienda), 'Todas las tiendas');
        repoblarUnicos('filterCargasProducto', cargasFilas.map(r => r.producto), 'Todos los tipos');
        renderCargas();
        mostrarSaldoCarga();
    });
}

function renderCargas() {
    const t = $('filterCargasTienda').value, p = $('filterCargasProducto').value;
    const d = cargasFilas.filter(r => (!t || r.tienda === t) && (!p || r.producto === p));
    $('cargasTableBody').innerHTML = d.slice(0, 500).map(r => `<tr><td>${fmtFecha(r.fecha)}</td><td>${esc(r.tienda)}</td><td>${esc(r.producto)}</td><td>${esc(r.concepto)}</td><td class="num">${r.entrada ? fmt(r.entrada) : ''}</td><td class="num">${r.salida ? fmt(r.salida) : ''}</td><td>${esc(r.observaciones)}</td><td class="text-end">${r.traslado_id
        ? `<span class="badge text-bg-light" title="Se anula desde Inventario > Traslados">Traslado #${r.traslado_id}</span>`
        : r.devolucion_id ? `<span class="badge text-bg-light" title="Se elimina desde el pedido (botón Devolución)">Devolución #${r.devolucion_id}</span>`
        : `<button type="button" class="btn btn-outline-danger btn-sm delete-carga" data-id="${r.id}"><i class="bi bi-trash"></i> Eliminar</button>`}</td></tr>`).join('')
        || '<tr><td colspan="8" class="text-muted">Sin cargas</td></tr>';
}

async function mostrarSaldoCarga() {
    const t = $('cargaTienda').value, p = $('cargaProducto').value;
    const ref = referencias.find(r => r.nombre === p);
    $('cargaUnidad').textContent = ref ? `(${ref.unidad.toLowerCase()})` : '';
    if (!t || !p) { $('cargaSaldoActual').textContent = ''; return; }
    const { data } = await sb.from('inventario').select('saldo').eq('kt', t.trim().toUpperCase()).eq('kp', p.trim().toUpperCase());
    $('cargaSaldoActual').textContent = data?.length
        ? `Saldo actual en ${t}: ${fmt(data[0].saldo)}`
        : `${t} no tiene inventario cargado de ${p}: esta será la carga inicial (las ventas se descuentan desde su fecha).`;
}

function handleCargaSubmit(e) {
    e.preventDefault();
    const cant = num($('cargaCantidad').value);
    const esEntrada = $('cargaMovimiento').value === 'entrada';
    const d = {
        fecha: $('cargaFecha').value,
        tienda: $('cargaTienda').value,
        producto: $('cargaProducto').value,
        concepto: $('cargaConcepto').value.trim().toUpperCase(),
        entrada: esEntrada ? cant : null,
        salida: esEntrada ? null : cant,
        observaciones: $('cargaObservaciones').value.trim() || null,
    };
    run(async () => {
        ok(await sb.from('ingresos_inventario').insert(d));
        showAlert(`${esEntrada ? 'Entrada' : 'Salida'} de ${fmt(cant)} de ${d.producto} en ${d.tienda} registrada`, 'success');
        $('cargaCantidad').value = '';
        $('cargaObservaciones').value = '';
        loadCargas();
    });
}

function eliminarCarga(id) {
    const r = cargasFilas.find(x => x.id === id);
    if (!confirm(`¿Eliminar la carga de ${fmt(r?.entrada || r?.salida)} de ${r?.producto} en ${r?.tienda} (${fmtFecha(r?.fecha)})?`)) return;
    run(async () => {
        ok(await sb.from('ingresos_inventario').delete().eq('id', id));
        showAlert('Carga eliminada; el saldo del inventario se recalculó', 'success');
        loadCargas();
    });
}

// ---------------------------------------------------------------- inventario: carga masiva desde Excel
const COLS_CARGA = ['Fecha', 'Tienda / Bodega', 'Tipo (material)', 'Movimiento', 'Cantidad', 'Concepto', 'Observaciones'];
const MAX_FILAS_CARGA = 5000;
let filasMasivas = [];

function descargarPlantillaCarga() {
    const fija = !esAdmin() && perfil?.tienda;
    const tiendas = fija ? [perfil.tienda] : maestros.tiendas.filter(x => x.activo !== false).map(x => x.nombre);
    const refs = referencias.filter(r => r.activo && r.controla_inventario);
    const wb = XLSX.utils.book_new();
    const carga = XLSX.utils.aoa_to_sheet([COLS_CARGA]);
    carga['!cols'] = [12, 24, 30, 12, 10, 16, 30].map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(wb, carga, 'Carga');
    const filas = Math.max(tiendas.length, refs.length, 5);
    const conceptos = ['INV INICIAL', 'COMPRA', 'AJUSTE', 'DEVOLUCION'];
    const listas = XLSX.utils.aoa_to_sheet([['Tiendas / Bodegas', 'Tipos (material)', 'Unidad', 'Movimiento', 'Conceptos sugeridos'],
        ...Array.from({ length: filas }, (_, i) => [tiendas[i] ?? '', refs[i]?.nombre ?? '', refs[i] ? (refs[i].unidad || '').toLowerCase() : '',
            ['ENTRADA', 'SALIDA'][i] ?? '', conceptos[i] ?? ''])]);
    listas['!cols'] = [24, 30, 10, 12, 20].map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(wb, listas, 'Listas');
    const ayuda = XLSX.utils.aoa_to_sheet([
        ['Cómo llenar la hoja "Carga" (una fila por movimiento)'], [],
        ['Fecha', 'Fecha del movimiento (dd/mm/aaaa). Si se deja vacía se usa la fecha de hoy.'],
        ['Tienda / Bodega', fija ? `Se carga siempre en su bodega (${fija}); puede dejarla vacía.` : 'Igual que en la hoja "Listas".'],
        ['Tipo (material)', 'Igual que en la hoja "Listas". Si no existe, créelo antes en Maestros > Tipos.'],
        ['Movimiento', 'ENTRADA (suma) o SALIDA (resta). Si se deja vacío se toma ENTRADA.'],
        ['Cantidad', 'Mayor que cero, en la unidad del tipo (gramos o unidades).'],
        ['Concepto', 'Ej. INV INICIAL, COMPRA, AJUSTE. Si se deja vacío se usa CARGA MASIVA.'],
        ['Observaciones', 'Opcional.'], [],
        ['Si alguna fila tiene un error no se carga nada: corrija el archivo y súbalo de nuevo.'],
    ]);
    ayuda['!cols'] = [{ wch: 18 }, { wch: 90 }];
    XLSX.utils.book_append_sheet(wb, ayuda, 'Instrucciones');
    XLSX.writeFile(wb, 'Plantilla_carga_inventario.xlsx');
}

// "1,234.5" o "1234,5" -> número (la coma es decimal solo si no hay punto y no separa miles)
function numeroDeTexto(v) {
    const t = String(v ?? '').replace(/\s/g, '');
    if (!t) return NaN;
    if (t.includes('.') || /^\d{1,3}(,\d{3})+$/.test(t)) return Number(t.replace(/,/g, ''));
    return Number(t.replace(',', '.'));
}

// Fecha de Excel (número de serie, texto dd/mm/aaaa o aaaa-mm-dd) -> 'aaaa-mm-dd'
function fechaDeExcel(v) {
    if (v === '' || v === null || v === undefined) return hoyISO();
    if (typeof v === 'number') return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
    const t = String(v).trim();
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return valida(m[1], m[2], m[3]);
    m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
    if (m) return valida(m[3].length === 2 ? '20' + m[3] : m[3], m[2], m[1]);
    return null;
    function valida(y, mo, d) {
        const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const f = new Date(iso + 'T00:00:00Z');
        return !isNaN(f) && f.toISOString().slice(0, 10) === iso ? iso : null;
    }
}

function leerArchivoCarga(archivo) {
    run(async () => {
        const wb = XLSX.read(await archivo.arrayBuffer());
        const hoja = wb.Sheets.Carga || wb.Sheets[wb.SheetNames[0]];
        const crudas = XLSX.utils.sheet_to_json(hoja, { defval: '', raw: true });
        // Columnas por nombre (sin importar mayúsculas, tildes ni el orden)
        const clave = k => norm(k).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const col = (r, ...prefijos) => { const k = Object.keys(r).find(k => prefijos.some(p => clave(k).startsWith(p))); return k ? r[k] : ''; };
        const fija = !esAdmin() && perfil?.tienda;
        const tiendas = maestros.tiendas.filter(x => x.activo !== false);
        const refs = referencias.filter(r => r.activo && r.controla_inventario);
        filasMasivas = [];
        crudas.forEach((r, i) => {
            const valores = Object.values(r).map(v => String(v).trim());
            if (!valores.some(Boolean)) return;   // fila vacía
            const errores = [];
            const fecha = fechaDeExcel(col(r, 'fecha'));
            if (!fecha) errores.push('Fecha no válida');
            const tTexto = String(col(r, 'tienda', 'bodega')).trim();
            let tienda = tiendas.find(t => norm(t.nombre) === norm(tTexto))?.nombre;
            if (fija) {
                if (tTexto && norm(tTexto) !== norm(fija)) errores.push(`Solo puede cargar en su bodega (${fija})`);
                tienda = fija;
            } else if (!tTexto) errores.push('Falta la tienda / bodega');
            else if (!tienda) errores.push(`Tienda "${tTexto}" no existe o está inactiva`);
            const pTexto = String(col(r, 'tipo', 'referencia', 'producto', 'material')).trim();
            const ref = refs.find(x => norm(x.nombre) === norm(pTexto));
            if (!pTexto) errores.push('Falta el tipo (material)');
            else if (!ref) errores.push(`Tipo "${pTexto}" no existe, está inactivo o no lleva inventario`);
            const mov = norm(col(r, 'movimiento', 'tipo de movimiento'));
            const esEntrada = !mov || ['entrada', 'e', '+', 'ingreso'].includes(mov);
            if (!esEntrada && !['salida', 's', '-', 'ajuste', 'salida / ajuste'].includes(mov)) errores.push('Movimiento debe ser ENTRADA o SALIDA');
            const cTexto = col(r, 'cantidad');
            const cant = typeof cTexto === 'number' ? cTexto : numeroDeTexto(cTexto);
            if (!(cant > 0)) errores.push('Cantidad debe ser mayor que cero');
            filasMasivas.push({
                fila: (r.__rowNum__ ?? i + 1) + 1, errores,
                d: {
                    fecha, tienda: tienda || tTexto, producto: ref?.nombre || pTexto,
                    concepto: String(col(r, 'concepto')).trim().toUpperCase() || 'CARGA MASIVA',
                    entrada: esEntrada ? Math.round(cant * 100) / 100 : null,
                    salida: esEntrada ? null : Math.round(cant * 100) / 100,
                    observaciones: String(col(r, 'observ')).trim() || null,
                },
                unidad: (ref?.unidad || '').toLowerCase(),
            });
        });
        if (!filasMasivas.length) { limpiarCargaMasiva(); showAlert('El archivo no tiene filas para cargar (revise que use la hoja "Carga" de la plantilla).', 'warning'); return; }
        if (filasMasivas.length > MAX_FILAS_CARGA) { limpiarCargaMasiva(); showAlert(`El archivo tiene ${filasMasivas.length} filas; el máximo por carga es ${MAX_FILAS_CARGA}. Divídalo en varios archivos.`, 'warning'); return; }
        renderCargaMasiva();
    });
}

function renderCargaMasiva() {
    const malas = filasMasivas.filter(x => x.errores.length).length;
    // Primero las filas con error, para corregirlas
    const orden = [...filasMasivas].sort((a, b) => (b.errores.length > 0) - (a.errores.length > 0) || a.fila - b.fila);
    $('masivaBody').innerHTML = orden.map(({ fila, errores, d, unidad }) => `<tr class="${errores.length ? 'con-error' : ''}">
        <td class="num">${fila}</td><td>${d.fecha ? fmtFecha(d.fecha) : ''}</td><td>${esc(d.tienda)}</td><td>${esc(d.producto)}</td>
        <td>${d.entrada !== null ? 'Entrada' : 'Salida'}</td><td class="num">${fmt(d.entrada ?? d.salida)} <span class="text-muted small">${esc(unidad)}</span></td>
        <td>${esc(d.concepto)}</td><td>${esc(d.observaciones)}</td>
        <td>${errores.length ? `<span class="revision-error">${errores.map(esc).join('<br>')}</span>` : '<span class="revision-ok"><i class="bi bi-check2"></i> Lista</span>'}</td></tr>`).join('');
    const total = (campo) => filasMasivas.filter(x => !x.errores.length).reduce((s, x) => s + num(x.d[campo]), 0);
    $('masivaResumen').innerHTML = malas
        ? `<span class="revision-error fw-semibold">${malas} de ${filasMasivas.length} fila(s) con error.</span> Corrija el archivo y súbalo de nuevo; no se cargará nada mientras haya errores.`
        : `<strong>${filasMasivas.length}</strong> fila(s) listas · entradas ${fmt(total('entrada'))} · salidas ${fmt(total('salida'))}`;
    $('masivaConfirmar').disabled = malas > 0;
    $('masivaConfirmar').innerHTML = `<i class="bi bi-upload me-1"></i> Cargar ${filasMasivas.length} fila(s)`;
    $('masivaVista').classList.remove('d-none');
}

function limpiarCargaMasiva() {
    filasMasivas = [];
    $('archivoCarga').value = '';
    $('masivaVista').classList.add('d-none');
    $('masivaBody').innerHTML = '';
}

function confirmarCargaMasiva() {
    if (!filasMasivas.length || filasMasivas.some(x => x.errores.length)) return;
    if (!confirm(`¿Cargar ${filasMasivas.length} movimiento(s) de inventario?`)) return;
    run(async () => {
        // Un solo insert: se guardan todas las filas o ninguna
        ok(await sb.from('ingresos_inventario').insert(filasMasivas.map(x => x.d)));
        showAlert(`${filasMasivas.length} movimiento(s) de inventario cargados`, 'success');
        limpiarCargaMasiva();
        loadCargas();
    });
}

// ---------------------------------------------------------------- inventario: saldos
let inventarioAbierto = false;
function loadInventoryData() {
    run(async () => {
        fullInventoryData = ok(await sb.from('inventario').select('*').order('tienda').order('producto'));
        // Los filtros se arman con lo que existe en el inventario
        const keep = id => $(id).value;
        let [t, p] = [keep('filterInventarioTienda'), keep('filterInventarioProducto')];
        // La primera vez muestra la tienda del usuario
        if (!inventarioAbierto) { inventarioAbierto = true; t = t || perfil?.tienda || ''; }
        // Incluye la tienda del usuario aunque todavía no tenga inventario cargado
        populateDropdown('filterInventarioTienda', [...new Set([...fullInventoryData.map(r => r.tienda), perfil?.tienda].filter(Boolean))], 'Todas');
        populateDropdown('filterInventarioProducto', [...new Set(fullInventoryData.map(r => r.producto))].sort(), 'Todas');
        $('filterInventarioTienda').value = t;
        $('filterInventarioProducto').value = p;
        filterInventory();
    });
}

// Filas según la vista elegida: por tienda y referencia, o total por referencia
function inventarioFiltrado() {
    const t = $('filterInventarioTienda').value, p = $('filterInventarioProducto').value;
    const d = fullInventoryData.filter(r => (!t || r.tienda === t) && (!p || r.producto === p));
    if ($('inventarioVista').value === 'tienda') return d;
    const g = {};
    d.forEach(r => {
        const x = g[r.kp] ??= { tienda: t || 'Todas', producto: r.producto, unidad: r.unidad, entradas: 0, salidas: 0, saldo: 0 };
        x.entradas += num(r.entradas); x.salidas += num(r.salidas); x.saldo += num(r.saldo);
    });
    return Object.values(g).sort((a, b) => a.producto.localeCompare(b.producto));
}

function filterInventory() {
    const d = inventarioFiltrado();
    const porTienda = $('inventarioVista').value === 'tienda';
    $('inventarioTableBody').innerHTML = d.map(r => `<tr ${porTienda ? `data-tienda="${esc(r.tienda)}" data-producto="${esc(r.producto)}" style="cursor:pointer"` : ''}><td>${esc(r.tienda)}</td><td>${esc(r.producto)}</td><td>${esc((r.unidad || '').toLowerCase())}</td><td class="num">${fmt(r.entradas)}</td><td class="num">${fmt(r.salidas)}</td><td class="num ${num(r.saldo) < 0 ? 'saldo-negativo' : ''}">${fmt(r.saldo)}</td></tr>`).join('');
    const sum = k => d.reduce((s, r) => s + num(r[k]), 0);
    $('inventarioEntradas').textContent = fmt(sum('entradas'));
    $('inventarioSalidas').textContent = fmt(sum('salidas'));
    $('inventarioSaldo').textContent = fmt(sum('saldo'));
    $('inventarioRowCount').textContent = d.length;
}

function exportInventario() {
    exportarExcel('Inventario', 'Inventario', inventarioFiltrado().map(r => ({
        'Tienda': r.tienda, 'Tipo': r.producto, 'Unidad': r.unidad,
        'Entradas': num(r.entradas), 'Salidas': num(r.salidas), 'Saldo': num(r.saldo),
    })));
}

// ---------------------------------------------------------------- inventario: movimientos (kardex)
function verMovimientos(tienda, producto) {
    llenarFiltrosMovimientos(tienda, producto);
    const tab = $('pills-movimientos-tab');
    if (tab.classList.contains('active')) loadMovimientos();
    else new bootstrap.Tab(tab).show();  // el evento shown dispara loadMovimientos
}

function llenarFiltrosMovimientos(tienda, producto) {
    const t = tienda ?? $('movTienda').value, p = producto ?? $('movProducto').value;
    populateDropdown('movTienda', [...new Set(fullInventoryData.map(r => r.tienda))], 'Seleccione Tienda...');
    populateDropdown('movProducto', [...new Set(fullInventoryData.filter(r => !t || r.tienda === t).map(r => r.producto))].sort(), 'Seleccione Tipo...');
    $('movTienda').value = t;
    $('movProducto').value = p;
}

function loadMovimientos() {
    run(async () => {
        if (!fullInventoryData.length) fullInventoryData = ok(await sb.from('inventario').select('*').order('tienda').order('producto'));
        llenarFiltrosMovimientos();
        const t = $('movTienda').value, p = $('movProducto').value;
        if (!t || !p) {
            movimientosFilas = [];
            $('movimientosTableBody').innerHTML = '';
            $('movimientosInfo').textContent = 'Seleccione tienda y tipo.';
            return;
        }
        const d = await fetchAll(() => sb.from('inventario_movimientos').select('*')
            .eq('tienda', t).eq('producto', p).order('fecha').order('origen').order('origen_id'));
        let saldo = 0;
        movimientosFilas = d.map(r => ({ ...r, saldo: saldo += num(r.entrada) - num(r.salida) }));
        $('movimientosTableBody').innerHTML = movimientosFilas.map(r => `<tr><td>${fmtFecha(r.fecha)}</td><td>${esc(r.origen)}</td><td>${esc(r.detalle)}</td><td class="num">${num(r.entrada) ? fmt(r.entrada) : ''}</td><td class="num">${num(r.salida) ? fmt(r.salida) : ''}</td><td class="num ${r.saldo < 0 ? 'saldo-negativo' : ''}">${fmt(r.saldo)}</td></tr>`).join('');
        const inv = fullInventoryData.find(r => r.tienda === t && r.producto === p);
        $('movimientosInfo').textContent = `${d.length} movimientos · Ventas descontadas desde ${fmtFecha(inv?.fecha_inicio)} · Saldo final ${fmt(saldo)}`;
    });
}

function exportMovimientos() {
    exportarExcel(`Movimientos_${$('movProducto').value}`, 'Movimientos', movimientosFilas.map(r => ({
        'Tienda': r.tienda, 'Tipo': r.producto, 'Fecha': aFecha(r.fecha), 'Origen': r.origen, 'Detalle': r.detalle,
        'Entrada': num(r.entrada), 'Salida': num(r.salida), 'Saldo': r.saldo,
    })));
}

// ---------------------------------------------------------------- clientes (listado)
function loadClientesData() {
    run(async () => {
        const [d] = await Promise.all([
            fetchAll(() => sb.from('clientes').select('*').order('id')),
            veEquipo() ? cargarPerfiles() : null,
        ]);
        d.forEach(recordarConsecutivo);
        fullClientesData = ordenarPorCodigo(d, 'id');
        filterClientes();
    });
}

function clientesFiltrados() {
    const q = norm($('filterClientes').value), tipo = $('filterClientesTipo').value;
    return fullClientesData.filter(c => (!tipo || c.tipo_cliente === tipo) &&
        (!q || coincideCodigo(c.id, q) || [c.nombre, c.dpi, c.nit, c.telefono, c.telefono2, c.correo].some(v => norm(v).includes(q))));
}

function filterClientes() {
    const d = clientesFiltrados();
    const admin = veEquipo();
    $('clientesTableBody').innerHTML = d.slice(0, 1500).map(c => `<tr>
        <td class="num fw-semibold">${esc(cod(c.id))}</td><td>${esc(c.nombre)}</td>
        <td>${c.tipo_cliente === 'MAYORISTA' ? '<span class="badge text-bg-warning">Mayorista</span>' : '<span class="badge text-bg-light">Minorista</span>'}</td>
        <td>${esc(c.dpi)}</td><td>${esc(c.nit)}</td>
        <td>${esc([c.telefono, c.telefono2].filter(Boolean).join(' / '))}</td><td>${esc(c.correo)}</td><td>${esc(c.direccion)}</td>
        <td>${esc(c.departamento)}</td>${admin ? `<td>${c.creado_por ? `${esc(nombreUsuario(c.creado_por))} <span class="text-muted">#${c.consecutivo ?? ''}</span>` : '<span class="text-muted">—</span>'}</td>` : ''}
        <td><button type="button" class="btn btn-outline-secondary btn-sm edit-client" data-id="${c.id}" title="Editar"><i class="bi bi-pencil"></i></button></td></tr>`).join('');
    $('clientesRowCount').textContent = d.length + (d.length > 1500 ? ' (se muestran 1500; use el buscador)' : '');
}

function exportClientes() {
    exportarExcel('Clientes', 'Clientes', clientesFiltrados().map(c => ({
        'Código cliente': cod(c.id), ...(veEquipo() ? { 'Consecutivo del vendedor': c.consecutivo } : {}),
        'Tipo': c.tipo_cliente === 'MAYORISTA' ? 'Mayorista' : 'Minorista',
        'Nombre y apellido': c.nombre, 'DPI': c.dpi, 'NIT': c.nit, 'NIT2': c.nit2,
        'Teléfono': c.telefono, 'Otro teléfono': c.telefono2, 'Correo': c.correo, 'Dirección': c.direccion,
        'Departamento': c.departamento, 'Fecha de nacimiento': aFecha(c.fecha_nacimiento),
        'Referencia anterior': c.codigo_cliente, ...(veEquipo() ? { 'Responsable': nombreUsuario(c.creado_por) } : {}),
    })));
}

// ---------------------------------------------------------------- gestión de clientes (admin): editar, borrar y unir duplicados
let gcFilas = [], gcModal, gcActual = null, gcModo = 'borrar', gcDestino = null, gcDup = {};
const gcNombre = v => sinTildes(v).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const gcDigitos = v => String(v ?? '').replace(/\D/g, '');

function registrarGestionClientes() {
    gcModal = new bootstrap.Modal($('gcModal'));
    $('gestclientes-tab').addEventListener('shown.bs.tab', cargarGestionClientes);
    $('gcBuscar').addEventListener('input', renderGestionClientes);
    ['gcTipo', 'gcDueno', 'gcEstado'].forEach(id => $(id).addEventListener('change', renderGestionClientes));
    $('gcExcel').addEventListener('click', exportGestionClientes);
    $('gcBody').addEventListener('click', e => {
        const b = e.target.closest('[data-gc]');
        if (!b) return;
        const c = gcFilas.find(x => x.id === Number(b.dataset.id));
        if (b.dataset.gc === 'editar') abrirModalCliente(c, 'gestion'); else abrirGcModal(c, b.dataset.gc);
    });
    $('gcDestinoBuscar').addEventListener('input', renderGcDestinos);
    $('gcModal').addEventListener('click', e => { const b = e.target.closest('[data-destino]'); if (b) elegirGcDestino(Number(b.dataset.destino)); });
    $('gcConfirmar').addEventListener('click', confirmarGc);
}

function cargarGestionClientes() {
    run(async () => {
        const [cl, mov, bit] = await Promise.all([
            fetchAll(() => sb.from('clientes').select('*').order('id')),
            fetchAll(() => sb.rpc('gestion_clientes').order('id')),
            sb.from('clientes_eliminados_detalle').select('*').order('eliminado_en', { ascending: false }).limit(300).then(ok),
            cargarPerfiles(),
        ]);
        const m = Object.fromEntries(mov.map(x => [x.id, x]));
        gcFilas = cl.map(c => ({ ...c, mov: m[c.id] || { pedidos: 0, lineas: 0, pagos: 0, devoluciones: 0, saldo: 0 } }));
        gcFilas.forEach(c => { c.movs = c.mov.lineas + c.mov.pagos + c.mov.devoluciones; });
        // Posibles duplicados: mismo DPI, mismo NIT (no CF) o mismo nombre
        const grupos = {};
        gcFilas.forEach(c => {
            const claves = [];
            const dpi = gcDigitos(c.dpi); if (dpi.length >= 6) claves.push('dpi:' + dpi);
            const nit = gcNombre(c.nit).replace(/ /g, ''); if (nit.length >= 3 && !['cf', 'c f', 'consumidorfinal'].includes(nit)) claves.push('nit:' + nit);
            const nom = gcNombre(c.nombre); if (nom.length >= 5) claves.push('nom:' + nom);
            claves.forEach(k => (grupos[k] ??= []).push(c.id));
        });
        gcDup = {};
        Object.values(grupos).filter(l => l.length > 1).forEach(l => l.forEach(id => {
            gcDup[id] ??= new Set();
            l.forEach(o => { if (o !== id) gcDup[id].add(o); });
        }));
        const d = $('gcDueno').value;
        $('gcDueno').innerHTML = '<option value="">Todos</option><option value="__sin">(sin asignar)</option>'
            + perfiles.map(p => `<option value="${p.id}">${esc(p.nombre || p.usuario)}</option>`).join('');
        $('gcDueno').value = [...$('gcDueno').options].some(o => o.value === d) ? d : '';
        renderGestionClientes();
        $('gcBitBody').innerHTML = bit.map(b => `<tr>
            <td class="text-nowrap">${fechaHoraGT(b.eliminado_en)}</td>
            <td>${b.accion === 'UNIDO' ? '<span class="badge text-bg-info">Unido</span>' : '<span class="badge text-bg-danger">Borrado</span>'}</td>
            <td><span class="text-muted">${esc(b.cliente_id)}</span> ${esc(b.nombre)}${b.datos?.dpi ? `<div class="small text-muted">DPI ${esc(b.datos.dpi)}</div>` : ''}</td>
            <td>${b.unido_a ? `<span class="text-muted">${esc(b.unido_a)}</span> ${esc(b.unido_a_nombre)}` : '—'}</td>
            <td class="small">${b.movidos ? `${b.movidos.ventas} línea(s) de venta, ${b.movidos.pagos} pago(s), ${b.movidos.devoluciones} devolución(es)` : '—'}</td>
            <td>${esc(b.motivo)}</td><td>${esc(b.eliminado_por_nombre || '')}</td></tr>`).join('')
            || '<tr><td colspan="7" class="text-muted">Todavía no se ha borrado ni unido ningún cliente.</td></tr>';
    });
}

function gestionFiltrada() {
    const q = norm($('gcBuscar').value), tipo = $('gcTipo').value, due = $('gcDueno').value, est = $('gcEstado').value;
    return gcFilas.filter(c => (!tipo || c.tipo_cliente === tipo)
        && (!due || (due === '__sin' ? !c.creado_por : c.creado_por === due))
        && (!est || (est === 'sin' ? !c.movs : est === 'con' ? c.movs > 0 : !!gcDup[c.id]))
        && (!q || String(c.id).includes(q) || [c.nombre, c.dpi, c.nit, c.telefono, c.telefono2, c.correo].some(v => norm(v).includes(q))));
}

function renderGestionClientes() {
    const d = gestionFiltrada();
    // Duplicados juntos para revisarlos uno al lado del otro
    if ($('gcEstado').value === 'dup') d.sort((a, b) => gcNombre(a.nombre).localeCompare(gcNombre(b.nombre)) || a.id - b.id);
    const sinMov = gcFilas.filter(c => !c.movs).length, dups = Object.keys(gcDup).length;
    $('gcResumen').textContent = `${gcFilas.length} clientes · ${sinMov} sin movimientos · ${dups} posibles duplicados · se muestran ${Math.min(d.length, 1500)} de ${d.length}`;
    $('gcBody').innerHTML = d.slice(0, 1500).map(c => `<tr>
        <td class="num fw-semibold">${c.id}</td>
        <td>${esc(c.nombre)}${gcDup[c.id] ? ` <span class="badge text-bg-warning" title="Mismo DPI, NIT o nombre que: ${[...gcDup[c.id]].join(', ')}">posible duplicado de ${[...gcDup[c.id]].slice(0, 3).join(', ')}</span>` : ''}</td>
        <td>${c.tipo_cliente === 'MAYORISTA' ? '<span class="badge text-bg-warning">Mayorista</span>' : '<span class="badge text-bg-light">Minorista</span>'}</td>
        <td>${esc(c.dpi)}</td><td>${esc(c.nit)}</td><td>${esc([c.telefono, c.telefono2].filter(Boolean).join(' / '))}</td><td>${esc(c.departamento)}</td>
        <td>${c.creado_por ? esc(nombreUsuario(c.creado_por)) : '<span class="text-muted">—</span>'}</td>
        <td class="num">${c.mov.pedidos || ''}</td><td class="num">${c.mov.pagos || ''}</td>
        <td class="num ${num(c.mov.saldo) > 0.005 ? 'fw-semibold' : 'text-muted'}">${c.movs ? fmtQ(c.mov.saldo) : ''}</td>
        <td>${c.mov.ultima_actividad ? fmtFecha(c.mov.ultima_actividad) : '<span class="text-muted small">sin movimientos</span>'}</td>
        <td class="text-end text-nowrap">
          <button type="button" class="btn btn-outline-secondary btn-sm" data-gc="editar" data-id="${c.id}" title="Editar"><i class="bi bi-pencil"></i></button>
          <button type="button" class="btn btn-outline-primary btn-sm" data-gc="unir" data-id="${c.id}" title="Unir con otro cliente (duplicado)"><i class="bi bi-intersect"></i></button>
          ${c.movs ? '' : `<button type="button" class="btn btn-outline-danger btn-sm" data-gc="borrar" data-id="${c.id}" title="Borrar"><i class="bi bi-trash"></i></button>`}
        </td></tr>`).join('') || '<tr><td colspan="13" class="text-muted">No hay clientes con estos filtros.</td></tr>';
}

const gcTextoMov = c => c.movs
    ? `${c.mov.pedidos} pedido(s) (${c.mov.lineas} línea(s) de venta), ${c.mov.pagos} pago(s), ${c.mov.devoluciones} devolución(es) · saldo ${fmtQ(c.mov.saldo)}`
    : 'Sin movimientos';

function abrirGcModal(c, modo) {
    gcActual = c; gcModo = modo; gcDestino = null;
    $('gcTitulo').textContent = modo === 'unir' ? `Unir el cliente ${c.id} con otro` : `Borrar el cliente ${c.id}`;
    const fila = (a, b) => `<div class="d-flex justify-content-between gap-2 border-bottom py-1"><span class="text-muted">${a}</span><span class="text-end fw-semibold">${b}</span></div>`;
    $('gcInfo').innerHTML = fila('Cliente', `${c.id} · ${esc(c.nombre)}`) + fila('DPI / NIT', `${esc(c.dpi || '—')} / ${esc(c.nit || '—')}`)
        + fila('Teléfono', esc([c.telefono, c.telefono2].filter(Boolean).join(' / ') || '—')) + fila('Vendedor dueño', esc(nombreUsuario(c.creado_por) || '—'))
        + fila('Movimientos', gcTextoMov(c));
    $('gcUnirGrupo').classList.toggle('d-none', modo !== 'unir');
    $('gcMotivo').value = ''; $('gcDestinoBuscar').value = '';
    $('gcSugeridos').innerHTML = gcDup[c.id]
        ? '<div class="small text-muted mb-1">Posibles duplicados:</div>' + [...gcDup[c.id]].map(id => gcFilas.find(x => x.id === id)).filter(Boolean)
            .map(o => `<button type="button" class="btn btn-sm btn-outline-warning me-1 mb-1" data-destino="${o.id}">${o.id} · ${esc(o.nombre)}</button>`).join('')
        : '';
    renderGcDestinos(); mostrarGcDestino();
    $('gcAyuda').textContent = modo === 'unir'
        ? `Las ventas, pagos y devoluciones de ${c.nombre} pasan al cliente correcto, y ${c.nombre} se borra. Queda en la bitácora con su usuario y la hora.`
        : 'El cliente se borra y queda una copia de sus datos en la bitácora con su usuario y la hora.';
    $('gcConfirmar').textContent = modo === 'unir' ? 'Unir y borrar el duplicado' : 'Borrar cliente';
    gcModal.show();
}

function renderGcDestinos() {
    const q = norm($('gcDestinoBuscar').value);
    $('gcDestinoLista').innerHTML = !q ? '' : gcFilas.filter(o => o.id !== gcActual?.id
            && (String(o.id).includes(q) || [o.nombre, o.dpi, o.nit, o.telefono].some(v => norm(v).includes(q))))
        .slice(0, 30).map(o => `<button type="button" class="list-group-item list-group-item-action" data-destino="${o.id}">
            <span class="badge text-bg-secondary me-2">${o.id}</span>${esc(o.nombre)} <small class="text-muted ms-1">${esc(o.dpi || o.nit || o.telefono || '')} · ${esc(nombreUsuario(o.creado_por) || 'sin dueño')}</small></button>`).join('')
        || '<div class="small text-muted p-2">Ningún cliente coincide.</div>';
}

function elegirGcDestino(id) {
    gcDestino = gcFilas.find(x => x.id === id) || null;
    $('gcDestinoLista').innerHTML = ''; $('gcDestinoBuscar').value = '';
    mostrarGcDestino();
}

function mostrarGcDestino() {
    const d = gcDestino;
    $('gcDestinoSel').classList.toggle('d-none', !d);
    if (!d) return;
    const otroDueno = d.creado_por !== gcActual.creado_por;
    $('gcDestinoSel').innerHTML = `<strong>Cliente correcto:</strong> ${d.id} · ${esc(d.nombre)} <span class="text-muted">(${esc(d.dpi || d.nit || 'sin DPI/NIT')} · ${esc(nombreUsuario(d.creado_por) || 'sin dueño')})</span>
        <div class="small">${gcTextoMov(d)}</div>`
        + (otroDueno ? `<div class="small text-warning-emphasis mt-1"><i class="bi bi-exclamation-triangle"></i> Tiene otro vendedor dueño: los pagos sin envío de ${esc(gcActual.nombre)} pasarán a contar para ${esc(nombreUsuario(d.creado_por) || 'nadie')}.</div>` : '');
}

function confirmarGc() {
    const c = gcActual, motivo = $('gcMotivo').value.trim();
    if (!c) return;
    if (gcModo === 'unir' && !gcDestino) { showAlert('Elija el cliente correcto al que pasan los movimientos.', 'warning'); $('gcDestinoBuscar').focus(); return; }
    if (motivo.length < 5) { showAlert('Escriba el motivo.', 'warning'); $('gcMotivo').focus(); return; }
    const pregunta = gcModo === 'unir'
        ? `¿Unir el cliente ${c.id} (${c.nombre}) con ${gcDestino.id} (${gcDestino.nombre})?\n\n${gcTextoMov(c)} pasan a ${gcDestino.nombre}, y el cliente ${c.id} se borra.\n\nMotivo: ${motivo}`
        : `¿Borrar el cliente ${c.id} (${c.nombre})?\n\nMotivo: ${motivo}`;
    if (!confirm(pregunta)) return;
    run(async () => {
        if (gcModo === 'unir') {
            const m = ok(await sb.rpc('unir_clientes', { p_origen: c.id, p_destino: gcDestino.id, p_motivo: motivo }));
            showAlert(`Cliente ${c.id} unido con ${gcDestino.id} (${gcDestino.nombre}): pasaron ${m.ventas} línea(s) de venta, ${m.pagos} pago(s) y ${m.devoluciones} devolución(es).`, 'success');
        } else {
            ok(await sb.rpc('eliminar_cliente', { p_cliente: c.id, p_motivo: motivo }));
            showAlert(`Cliente ${c.id} (${c.nombre}) borrado.`, 'success');
        }
        gcModal.hide();
        cargarGestionClientes();
    });
}

function exportGestionClientes() {
    exportarExcel('Gestion_clientes', 'Clientes', gestionFiltrada().map(c => ({
        'Código': c.id, 'Nombre': c.nombre, 'Tipo': c.tipo_cliente === 'MAYORISTA' ? 'Mayorista' : 'Minorista', 'DPI': c.dpi, 'NIT': c.nit,
        'Teléfono': c.telefono, 'Otro teléfono': c.telefono2, 'Correo': c.correo, 'Departamento': c.departamento,
        'Vendedor dueño': nombreUsuario(c.creado_por), 'Pedidos': c.mov.pedidos, 'Pagos': c.mov.pagos, 'Devoluciones': c.mov.devoluciones,
        'Saldo': num(c.mov.saldo), 'Última actividad': aFecha(c.mov.ultima_actividad),
        'Posible duplicado de': gcDup[c.id] ? [...gcDup[c.id]].join(', ') : '',
    })));
}

// ---------------------------------------------------------------- usuarios (administradores)
function loadUsuarios() {
    run(async () => {
        const [, clientes, uso] = await Promise.all([
            cargarPerfiles(),
            fetchAll(() => sb.from('clientes').select('creado_por')),
            sb.rpc('uso_rangos_clientes').then(({ data }) => data || []),
        ]);
        const usoRango = Object.fromEntries(uso.map(u => [u.perfil_id, u]));
        // Propone el siguiente bloque libre de 1,000 códigos: 1001-2000, 2001-3000...
        if (!$('usrRangoDesde').value && !$('usrRangoHasta').value) {
            const ultimo = Math.max(1000, ...perfiles.map(p => p.rango_hasta || 0));
            const desde = Math.ceil(ultimo / 1000) * 1000 + 1;
            $('usrRangoDesde').value = desde; $('usrRangoHasta').value = desde + 999;
        }
        const porUsuario = {};
        clientes.forEach(c => { if (c.creado_por) porUsuario[c.creado_por] = (porUsuario[c.creado_por] || 0) + 1; });
        $('usuariosTableBody').innerHTML = perfiles.map(p => {
            const yo = p.id === perfil.id;
            const u = usoRango[p.id];
            return `<tr class="${p.activo ? '' : 'text-muted'}" data-id="${p.id}">
                <td><button type="button" class="btn btn-link p-0 usr-foto" data-id="${p.id}" title="Cambiar foto" aria-label="Cambiar foto de ${esc(p.nombre || p.usuario)}">${avatarHtml(p.nombre || p.usuario, p.foto)}</button></td>
                <td>${esc(p.nombre)}${yo ? ' <span class="badge text-bg-light">usted</span>' : ''}</td>
                <td class="fw-semibold">${esc(p.usuario || aUsuario(p.email))}</td>
                <td>${ROLES[p.rol] || 'Vendedor'}${p.supervisor_id ? `<div class="small text-muted">a cargo de ${esc(nombreUsuario(p.supervisor_id))}</div>` : ''}</td>
                <td><select class="form-select form-select-sm usr-tienda" data-id="${p.id}" aria-label="Tienda">
                    <option value="">(sin tienda)</option>
                    ${[...new Set([...maestros.tiendas.filter(x => x.activo !== false).map(x => x.nombre), p.tienda].filter(Boolean))]
                        .map(n => `<option value="${esc(n)}" ${n === p.tienda ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></td>
                <td><select class="form-select form-select-sm usr-vendedor" data-id="${p.id}" aria-label="Vendedor de Maestros">
                    ${(() => { const auto = maestros.vendedores.find(v => norm(v.nombre) === norm(p.nombre));
                        return `<option value="">${auto ? `(automático: ${esc(auto.nombre)})` : '(sin vincular)'}</option>`
                            + maestros.vendedores.map(v => `<option value="${esc(v.nombre)}" ${v.nombre === p.vendedor ? 'selected' : ''}>${esc(v.nombre)}</option>`).join(''); })()}</select></td>
                <td style="min-width: 210px"><div class="input-group input-group-sm">
                    <input type="number" class="form-control usr-rango usr-desde" value="${p.rango_desde ?? ''}" min="1" placeholder="desde" aria-label="Desde">
                    <span class="input-group-text">–</span>
                    <input type="number" class="form-control usr-rango usr-hasta" value="${p.rango_hasta ?? ''}" min="1" placeholder="hasta" aria-label="Hasta"></div>
                    <div class="small text-muted">${p.rango_desde == null ? 'Numeración general'
                        : u ? `${u.usados} usados · ${u.proximo == null ? '<span class="text-danger">rango lleno</span>' : `próximo ${u.proximo}`}` : ''}</div></td>
                <td class="text-center"><div class="form-check form-switch d-inline-block m-0"><input class="form-check-input usr-activo" type="checkbox" role="switch" data-id="${p.id}" ${p.activo ? 'checked' : ''} ${yo ? 'disabled' : ''} aria-label="Activo"></div></td>
                <td class="num">${porUsuario[p.id] || 0}</td>
                <td class="text-end"><button type="button" class="btn btn-outline-secondary btn-sm usr-password" data-id="${p.id}" data-nombre="${esc(p.nombre || p.usuario)}"><i class="bi bi-key"></i> Contraseña</button></td></tr>`;
        }).join('');
    });
}

function actualizarUsuario(el, cambio) {
    run(async () => {
        const r = ok(await sb.from('perfiles').update(cambio).eq('id', el.dataset.id).select());
        if (!r.length) throw new Error('No se pudo actualizar el usuario');
        if ('activo' in cambio) showAlert(cambio.activo ? 'Usuario activado' : 'Usuario desactivado: ya no puede entrar', 'success');
        else if ('vendedor' in cambio) showAlert(cambio.vendedor ? `Usuario vinculado al vendedor ${cambio.vendedor}` : 'Vínculo con vendedor: automático por nombre', 'success');
        else showAlert(cambio.tienda ? `Usuario vinculado a ${cambio.tienda}` : 'Usuario sin tienda asignada', 'success');
        // Si el admin cambia su propia tienda, se aplica de inmediato
        if (r[0].id === perfil.id) { perfil = { ...perfil, ...r[0] }; mostrarTiendaUsuario(); aplicarTiendaUsuario(); }
        loadUsuarios();
    });
}

function guardarRangoUsuario(tr) {
    const desde = tr.querySelector('.usr-desde').value, hasta = tr.querySelector('.usr-hasta').value;
    if (!!desde !== !!hasta) return;   // espera a que estén los dos (o ninguno)
    const cambio = { rango_desde: desde ? Number(desde) : null, rango_hasta: hasta ? Number(hasta) : null };
    run(async () => {
        try {
            ok(await sb.from('perfiles').update(cambio).eq('id', tr.dataset.id));
        } catch (err) { loadUsuarios(); throw err; }   // vuelve a mostrar el rango que quedó guardado
        showAlert(desde ? `Rango de códigos ${desde} a ${hasta} asignado` : 'Usuario con numeración general', 'success');
        loadUsuarios();
    });
}

function agregarUsuario(e) {
    e.preventDefault();
    const usuario = $('usrUsuario').value.trim().toLowerCase();
    if (!!$('usrRangoDesde').value !== !!$('usrRangoHasta').value) {
        showAlert('Para el rango de códigos indique "del" y "al", o deje ambos vacíos.', 'warning');
        return;
    }
    run(async () => {
        const tienda = $('usrTienda').value || null;
        const nuevo = unico(ok(await sb.rpc('admin_crear_usuario', {
            p_usuario: usuario, p_nombre: $('usrNombre').value.trim(),
            p_password: $('usrPassword').value, p_rol: 'vendedor',
        })));
        const desde = $('usrRangoDesde').value, hasta = $('usrRangoHasta').value;
        const extra = { ...(tienda ? { tienda } : {}), ...(desde && hasta ? { rango_desde: Number(desde), rango_hasta: Number(hasta) } : {}) };
        if (Object.keys(extra).length) {
            const { error } = await sb.from('perfiles').update(extra).eq('id', nuevo.id);
            if (error) { loadUsuarios(); throw new Error(`Usuario creado, pero no se pudo guardar su tienda o rango: ${error.message}`); }
        }
        $('usuarioForm').reset();
        showAlert(`Vendedor creado${tienda ? ` en ${tienda}` : ''}. Entra con el usuario "${usuario}" y la contraseña que le asignó.`, 'success');
        loadUsuarios();
    });
}

// ---------------------------------------------------------------- comprobantes de pago (almacenamiento)
const BUCKET_COMPROBANTES = 'comprobantes';
const ESTADOS_VERIF = { PENDIENTE: ['Pendiente', 'text-bg-warning'], VALIDADO: ['Validado', 'text-bg-success'], RECHAZADO: ['Rechazado', 'text-bg-danger'] };
const badgeVerif = e => { const [t, c] = ESTADOS_VERIF[e || 'PENDIENTE'] || ESTADOS_VERIF.PENDIENTE; return `<span class="badge ${c}">${t}</span>`; };

// Sube el archivo y devuelve su ruta (pagos/AAAA-MM/<id>.<ext>)
async function subirComprobante(archivo) {
    if (archivo.size > 10 * 1024 * 1024) throw new Error('El comprobante pesa más de 10 MB.');
    const ext = (archivo.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const ruta = `pagos/${hoyISO().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from(BUCKET_COMPROBANTES).upload(ruta, archivo, { contentType: archivo.type || undefined, upsert: false });
    if (error) throw new Error(`No se pudo subir el comprobante: ${error.message}`);
    return ruta;
}

// Descarga el comprobante y devuelve una URL local para verlo
const comprobantesCache = {};
async function urlComprobante(ruta) {
    if (comprobantesCache[ruta]) return comprobantesCache[ruta];
    const { data, error } = await sb.storage.from(BUCKET_COMPROBANTES).download(ruta);
    if (error) throw new Error(`No se pudo abrir el comprobante: ${error.message}`);
    return (comprobantesCache[ruta] = { url: URL.createObjectURL(data), pdf: data.type === 'application/pdf' || /\.pdf$/i.test(ruta) });
}

function verComprobanteEnPestana(ruta) {
    run(async () => {
        const c = await urlComprobante(ruta);
        window.open(c.url, '_blank', 'noopener');
    });
}

// ---------------------------------------------------------------- verificación de pagos (administrador)
let verFilas = [], verGrupos = [], verActual = null, verModal, verCambios = {};

function registrarVerificacion() {
    verModal = new bootstrap.Modal($('verModal'));
    const hoy = hoyISO(), [y, m] = hoy.split('-').map(Number);
    $('verDesde').value = new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 10);
    $('verificacion-tab').addEventListener('shown.bs.tab', cargarVerificacion);
    ['verEstado', 'verDesde', 'verHasta'].forEach(id => $(id).addEventListener('change', cargarVerificacion));
    ['verMetodo', 'verVendedora'].forEach(id => $(id).addEventListener('change', renderVerificacion));
    $('verBuscar').addEventListener('input', renderVerificacion);
    $('verBody').addEventListener('click', e => {
        const b = e.target.closest('[data-ver]');
        if (!b) return;
        const g = verGrupos.find(x => x.clave === b.dataset.clave);
        if (b.dataset.ver === 'revisar') abrirVerificacion(g);
        if (b.dataset.ver === 'validar') verificarGrupo(g, 'VALIDADO', '');
    });
    $('verValidar').addEventListener('click', () => verificarGrupo(verActual, 'VALIDADO', $('verNota').value));
    $('verRechazar').addEventListener('click', () => {
        if (!$('verNota').value.trim()) { showAlert('Escriba en la nota por qué se rechaza el pago.', 'warning'); $('verNota').focus(); return; }
        verificarGrupo(verActual, 'RECHAZADO', $('verNota').value);
    });
    $('verPendiente').addEventListener('click', () => verificarGrupo(verActual, 'PENDIENTE', $('verNota').value));
    $('verAdjuntar').addEventListener('change', e => { if (e.target.files[0]) adjuntarComprobanteAdmin(e.target.files[0]); e.target.value = ''; });
    $('verBancoGuardar').addEventListener('click', cambiarBancoPago);
    $('verExcel').addEventListener('click', exportVerificacion);
}

function cargarVerificacion() {
    const estado = $('verEstado').value, desde = $('verDesde').value, hasta = $('verHasta').value;
    run(async () => {
        verFilas = await fetchAll(() => {
            let q = sb.from('pagos_detalle').select('*');
            if (estado) q = q.eq('estado_verificacion', estado);
            if (desde) q = q.gte('fecha_pago', desde);
            if (hasta) q = q.lte('fecha_pago', hasta);
            return q.order('fecha_pago', { ascending: false }).order('id', { ascending: false });
        });
        // Bitácora de cambios de banco (script 45); sin el script queda vacía
        verCambios = {};
        { const { data, error } = await sb.from('pagos_cambios_banco_detalle').select('*').order('cambiado_en');
          if (!error) (data || []).forEach(c => (verCambios[c.pago_id] ??= []).push(c)); }
        // Un pago aplicado a varios envíos se revisa una sola vez (mismo recibo)
        const g = {};
        verFilas.forEach(r => {
            const k = r.recibo || `p${r.id}`;
            const x = g[k] ??= { clave: k, ids: [], filas: [], fecha: r.fecha_pago, registro: r.registrado_por, cliente: r.cliente, cliente_id: r.cliente_id,
                metodo: r.metodo_pago, boleta: r.boleta, comprobante: null, estado: r.estado_verificacion, valor: 0, obs: r.observaciones,
                verificado: r.verificado_por_nombre, verificado_en: r.verificado_en, nota: r.nota_verificacion, creado: r.created_at };
            x.ids.push(r.id); x.filas.push(r); x.valor += num(r.valor_pagado);
            x.comprobante ||= r.comprobante;
        });
        verGrupos = Object.values(g);
        verGrupos.forEach(x => x.cambios = cambiosBancoDe(x.ids));
        const v = $('verMetodo').value, u = $('verVendedora').value, prevOpc = $('verMetodo').options.length > 0;
        const metodos = [...new Set(verGrupos.map(x => x.metodo).filter(Boolean))].sort();
        $('verMetodo').innerHTML = `<option value="__noefectivo">Todos menos efectivo</option><option value="">Todos</option>` + metodos.map(mt => `<option>${esc(mt)}</option>`).join('');
        $('verMetodo').value = v !== '' || prevOpc ? ([...$('verMetodo').options].some(o => o.value === v) ? v : '__noefectivo') : '__noefectivo';
        populateDropdown('verVendedora', [...new Set(verGrupos.map(x => x.registro).filter(Boolean))].sort(), 'Todas');
        $('verVendedora').value = u;
        renderVerificacion();
        actualizarBadgeVerificacion();
    });
}

function verificacionFiltrada() {
    const mt = $('verMetodo').value, u = $('verVendedora').value, q = norm($('verBuscar').value);
    return verGrupos.filter(g => (mt === '__noefectivo' ? norm(g.metodo) !== 'efectivo' : !mt || g.metodo === mt)
        && (!u || g.registro === u)
        && (!q || [g.cliente, g.boleta, g.registro, g.obs, cod(g.cliente_id), ...g.filas.map(f => f.envio)].some(x => norm(x).includes(q))));
}

function renderVerificacion() {
    const d = verificacionFiltrada();
    const kpi = (est, idV, idS) => {
        const l = d.filter(g => g.estado === est);
        $(idV).textContent = fmtQ(l.reduce((t, g) => t + g.valor, 0));
        $(idS).textContent = `${l.length} pago(s)` + (est === 'PENDIENTE' ? ` · ${l.filter(g => !g.comprobante).length} sin comprobante` : '');
    };
    kpi('PENDIENTE', 'verKpiPend', 'verKpiPendSub'); kpi('VALIDADO', 'verKpiVal', 'verKpiValSub'); kpi('RECHAZADO', 'verKpiRech', 'verKpiRechSub');
    $('verBody').innerHTML = d.map(g => `<tr>
        <td>${fmtFecha(g.fecha)}</td><td>${esc(g.registro)}</td><td>${g.cliente_id ? `<span class="text-muted">${esc(cod(g.cliente_id))}</span> ` : ''}${esc(g.cliente)}</td>
        <td>${esc(g.metodo)}${g.cambios.length ? ` <i class="bi bi-arrow-left-right text-warning" title="Banco corregido: antes ${esc(g.cambios[0].metodo_anterior || '—')}"></i>` : ''}</td><td>${esc(g.boleta)}</td><td class="small">${g.filas.map(f => esc(f.envio || '—')).join(', ')}</td>
        <td class="num fw-semibold">${fmtQ(g.valor)}</td>
        <td>${g.comprobante ? '<span class="text-success"><i class="bi bi-paperclip"></i> Adjunto</span>' : '<span class="text-muted small">Sin adjunto</span>'}</td>
        <td>${badgeVerif(g.estado)}${g.verificado ? `<div class="small text-muted">${esc(g.verificado)}</div>` : ''}</td>
        <td class="text-end text-nowrap"><button type="button" class="btn btn-outline-secondary btn-sm" data-ver="revisar" data-clave="${esc(g.clave)}">Revisar</button>
          ${g.estado === 'PENDIENTE' ? `<button type="button" class="btn btn-gold btn-sm" data-ver="validar" data-clave="${esc(g.clave)}" title="Validar sin abrir"><i class="bi bi-check2"></i></button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="10" class="text-muted">No hay pagos con estos filtros.</td></tr>';
    $('verInfo').textContent = `${d.length} pago(s)`;
}

function abrirVerificacion(g) {
    verActual = g;
    $('verModalTitulo').textContent = `Revisar pago de ${fmtQ(g.valor)} · ${g.cliente || ''}`;
    $('verNota').value = g.nota || '';
    const fila = (a, b) => `<div class="d-flex justify-content-between gap-2 border-bottom py-1"><span class="text-muted">${a}</span><span class="text-end fw-semibold">${b}</span></div>`;
    $('verDetalle').innerHTML = `<div class="mb-2">${badgeVerif(g.estado)}${g.verificado ? ` <span class="text-muted">por ${esc(g.verificado)} · ${new Date(g.verificado_en).toLocaleString('es-GT', { timeZone: CFG.ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' })}</span>` : ''}</div>`
        + fila('Cliente', `${g.cliente_id ? esc(cod(g.cliente_id)) + ' · ' : ''}${esc(g.cliente)}`)
        + fila('Registró', esc(g.registro)) + fila('Fecha de pago', fmtFecha(g.fecha)) + fila('Método', esc(g.metodo))
        + fila('Boleta / recibo', esc(g.boleta) || '—') + fila('Valor total', fmtQ(g.valor))
        + fila('Aplicado a', g.filas.map(f => `${esc(f.envio || '—')}: ${fmtQ(f.valor_pagado)}`).join('<br>'))
        + (g.obs ? fila('Observaciones', esc(g.obs)) : '')
        + fila('Registrado el', new Date(g.creado).toLocaleString('es-GT', { timeZone: CFG.ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' }));
    $('verBancoNuevo').innerHTML = '<option value="">Seleccione el banco correcto…</option>'
        + maestros.metodos_pago.filter(m => m.activo !== false && m.nombre !== g.metodo).map(m => `<option>${esc(m.nombre)}</option>`).join('');
    $('verBancoMotivo').value = '';
    renderCambiosBanco(g);
    $('verPendiente').classList.toggle('d-none', g.estado === 'PENDIENTE');
    $('verValidar').classList.toggle('d-none', g.estado === 'VALIDADO');
    $('verRechazar').classList.toggle('d-none', g.estado === 'RECHAZADO');
    mostrarComprobanteVerificacion(g);
    verModal.show();
}

function mostrarComprobanteVerificacion(g) {
    $('verAdjuntarTxt').textContent = g.comprobante ? 'Reemplazar comprobante' : 'Adjuntar comprobante';
    $('verAbrir').classList.add('d-none');
    if (!g.comprobante) { $('verVisor').innerHTML = '<div class="comprobante-vacio"><i class="bi bi-file-earmark-x"></i><div>Este pago no tiene comprobante adjunto.</div></div>'; return; }
    $('verVisor').innerHTML = '<div class="comprobante-vacio">Cargando comprobante…</div>';
    urlComprobante(g.comprobante).then(c => {
        if (verActual !== g) return;
        $('verVisor').innerHTML = c.pdf ? `<iframe src="${c.url}" title="Comprobante"></iframe>` : `<img src="${c.url}" alt="Comprobante del pago">`;
        $('verAbrir').href = c.url; $('verAbrir').classList.remove('d-none');
    }).catch(err => { $('verVisor').innerHTML = `<div class="comprobante-vacio text-danger">${esc(err.message)}</div>`; });
}

function verificarGrupo(g, estado, nota) {
    if (!g) return;
    run(async () => {
        const n = ok(await sb.rpc('verificar_pagos', { p_ids: g.ids, p_estado: estado, p_nota: (nota || '').trim() || null }));
        verModal.hide();
        showAlert(`Pago de ${fmtQ(g.valor)} (${g.cliente || 'sin cliente'}) ${estado === 'VALIDADO' ? 'validado' : estado === 'RECHAZADO' ? 'rechazado' : 'devuelto a pendiente'}${n > 1 ? ` · ${n} partes` : ''}`, estado === 'RECHAZADO' ? 'warning' : 'success');
        cargarVerificacion();
    });
}

function adjuntarComprobanteAdmin(archivo) {
    const g = verActual;
    run(async () => {
        const ruta = await subirComprobante(archivo);
        ok(await sb.from('pagos').update({ comprobante: ruta }).in('id', g.ids));
        g.comprobante = ruta;
        mostrarComprobanteVerificacion(g);
        showAlert('Comprobante adjuntado', 'success');
        cargarVerificacion();
    });
}

// Exporta lo que se ve con los filtros (un renglón por pago; las partes de un recibo van juntas)
function exportVerificacion() {
    const ESTADO = { PENDIENTE: 'Pendiente', VALIDADO: 'Validado', RECHAZADO: 'Rechazado' };
    const estado = $('verEstado').selectedOptions[0]?.textContent || 'Todos';
    exportarExcel(`Verificacion_pagos_${estado}`, 'Pagos', verificacionFiltrada().map(g => ({
        'Fecha de pago': aFecha(g.fecha), 'Registró': g.registro, 'Código cliente': cod(g.cliente_id), 'Cliente': g.cliente,
        'Método / banco': g.metodo, 'Boleta / recibo': g.boleta, 'Valor': num(g.valor),
        'Envíos': g.filas.map(f => f.envio || '—').join(', '),
        'Detalle por envío': g.filas.length > 1 ? g.filas.map(f => `${f.envio || '—'}: ${fmtQ(f.valor_pagado)}`).join('; ') : '',
        'Comprobante': g.comprobante ? 'Sí' : 'No', 'Estado': ESTADO[g.estado] || g.estado,
        'Verificado por': g.verificado || '', 'Verificado el (Guatemala)': g.verificado_en ? fechaHoraGT(g.verificado_en) : '',
        'Nota de verificación': g.nota || '', 'Observaciones': g.obs || '',
        'Registrado el (Guatemala)': g.creado ? fechaHoraGT(g.creado) : '',
        'Banco corregido': g.cambios.length ? g.cambios.map(c => `${c.metodo_anterior || '—'} → ${c.metodo_nuevo || '—'} (${fechaHoraGT(c.cambiado_en)}, ${c.cambiado_por_nombre || ''}: ${c.motivo})`).join('; ') : '',
    })));
}

// ---- Cambio de banco de un pago (admin, con motivo; queda en la bitácora)
const fechaHoraGT = f => new Date(f).toLocaleString('es-GT', { timeZone: CFG.ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });

function cambiosBancoDe(ids) {
    // Las partes de un recibo cambian juntas: se muestra un solo registro por cambio
    const vistos = new Set();
    return ids.flatMap(id => verCambios[id] || [])
        .sort((a, b) => a.cambiado_en.localeCompare(b.cambiado_en))
        .filter(c => { const k = `${c.cambiado_en}|${c.metodo_anterior}|${c.metodo_nuevo}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
}

function renderCambiosBanco(g) {
    $('verBancoHist').innerHTML = g.cambios.length
        ? '<div class="fw-semibold mb-1">Historial de cambios de banco</div>' + g.cambios.map(c => `<div class="border-top py-1">
            <div><span class="text-decoration-line-through text-muted">${esc(c.metodo_anterior || '—')}</span> → <strong>${esc(c.metodo_nuevo || '—')}</strong></div>
            <div class="text-muted">${esc(c.cambiado_por_nombre || 'Sistema')} · ${fechaHoraGT(c.cambiado_en)} (hora de Guatemala)</div>
            <div>Motivo: ${esc(c.motivo)}</div></div>`).join('')
        : '<span class="text-muted">Este pago no ha tenido cambios de banco.</span>';
}

function cambiarBancoPago() {
    const g = verActual, nuevo = $('verBancoNuevo').value, motivo = $('verBancoMotivo').value.trim();
    if (!g) return;
    if (!nuevo) { showAlert('Elija el banco correcto.', 'warning'); $('verBancoNuevo').focus(); return; }
    if (motivo.length < 5) { showAlert('Escriba el motivo del cambio de banco.', 'warning'); $('verBancoMotivo').focus(); return; }
    const caja = [g.metodo, nuevo].some(m => norm(m) === 'efectivo')
        ? `\n\nOjo: el cambio ${norm(nuevo) === 'efectivo' ? 'entra a' : 'sale de'} EFECTIVO, así que se ajusta la caja menor de ${g.registro || 'quien lo registró'}.` : '';
    if (!confirm(`¿Cambiar el banco del pago de ${fmtQ(g.valor)} (${g.cliente || 'sin cliente'})?\n\n${g.metodo || '—'}  →  ${nuevo}\nMotivo: ${motivo}${caja}`)) return;
    run(async () => {
        const n = ok(await sb.rpc('cambiar_banco_pago', { p_ids: g.ids, p_metodo: nuevo, p_motivo: motivo }));
        verModal.hide();
        showAlert(`Banco cambiado de ${g.metodo || '—'} a ${nuevo}${n > 1 ? ` (${n} partes)` : ''}. Quedó registrado con su usuario y la hora.`, 'success');
        cargarVerificacion();
    });
}

async function actualizarBadgeVerificacion() {
    if (!esAdmin()) return;
    const { data } = await sb.from('pagos').select('recibo,id,metodo_pago').eq('estado_verificacion', 'PENDIENTE');
    const n = new Set((data || []).filter(p => norm(p.metodo_pago) !== 'efectivo').map(p => p.recibo || p.id)).size;
    $('badgeVerificacion').textContent = n;
    $('badgeVerificacion').classList.toggle('d-none', !n);
}

// ---------------------------------------------------------------- jerarquías (supervisores y sus vendedores)
const ROLES = { admin: 'Administrador', supervisor: 'Supervisor', vendedor: 'Vendedor' };
const etiquetaUsuario = p => `${p.nombre || p.usuario}${p.usuario ? ` (${p.usuario})` : ''}`;

function registrarJerarquias() {
    $('jerarquias-tab').addEventListener('shown.bs.tab', () => run(async () => { await cargarPerfiles(); renderJerarquias(); }));
    $('supervisorForm').addEventListener('submit', crearSupervisor);
    $('jerConvertirBoton').addEventListener('click', () => {
        const p = perfiles.find(x => x.id === $('jerConvertir').value);
        if (!p) return;
        if (!confirm(`¿Convertir a ${etiquetaUsuario(p)} en supervisor?`)) return;
        cambiarPerfil(p.id, { rol: 'supervisor', supervisor_id: null }, `${p.nombre || p.usuario} ahora es supervisor`);
    });
    $('jerarquias').addEventListener('click', e => {
        const b = e.target.closest('[data-jer]');
        if (!b) return;
        const { jer, id, sup } = b.dataset;
        const p = perfiles.find(x => x.id === id), s = perfiles.find(x => x.id === sup);
        if (jer === 'asignar') {
            const vid = b.closest('.input-group').querySelector('select').value;
            const v = perfiles.find(x => x.id === vid);
            if (!v) return;
            cambiarPerfil(vid, { supervisor_id: sup }, `${v.nombre || v.usuario} quedó a cargo de ${s.nombre || s.usuario}`);
        }
        if (jer === 'quitar') cambiarPerfil(id, { supervisor_id: null }, `${p.nombre || p.usuario} ya no está a cargo de ${s.nombre || s.usuario}`);
        if (jer === 'degradar' && confirm(`¿Quitar el rol de supervisor a ${etiquetaUsuario(p)}? Vuelve a ser vendedor y sus vendedores quedan sin supervisor.`))
            cambiarPerfil(id, { rol: 'vendedor' }, `${p.nombre || p.usuario} volvió a ser vendedor`);
    });
}

function cambiarPerfil(id, datos, mensaje) {
    run(async () => {
        ok(await sb.from('perfiles').update(datos).eq('id', id));
        await cargarPerfiles();
        renderJerarquias();
        showAlert(mensaje, 'success');
    });
}

function crearSupervisor(e) {
    e.preventDefault();
    const usuario = $('supUsuario').value.trim().toLowerCase();
    run(async () => {
        ok(await sb.rpc('admin_crear_usuario', {
            p_usuario: usuario, p_nombre: $('supNombre').value.trim(), p_password: $('supPassword').value, p_rol: 'supervisor',
        }));
        $('supervisorForm').reset();
        await cargarPerfiles();
        renderJerarquias();
        showAlert(`Supervisor creado. Entra con el usuario "${usuario}" y la contraseña que le asignó. Ahora asígnele sus vendedores.`, 'success');
    });
}

function renderJerarquias() {
    if ($('jerBodega').options.length <= 1) $('jerBodega').innerHTML = '<option value="">Elija una bodega…</option>'
        + [...new Set(perfiles.filter(p => p.activo && p.tienda).map(p => p.tienda))].sort().map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    if ($('jerBodega').value) renderOrganigrama($('jerOrg'), $('jerBodega').value, 'mes');
    const activos = perfiles.filter(p => p.activo);
    const supervisores = activos.filter(p => p.rol === 'supervisor');
    const vendedores = activos.filter(p => p.rol === 'vendedor');
    const nombre = id => { const p = perfiles.find(x => x.id === id); return p ? (p.nombre || p.usuario) : ''; };
    const detalle = v => [v.usuario, v.tienda].filter(Boolean).map(esc).join(' · ');
    populateDropdown('jerConvertir', [], 'Seleccione un vendedor...');
    $('jerConvertir').innerHTML += vendedores.map(v => `<option value="${v.id}">${esc(etiquetaUsuario(v))}</option>`).join('');
    $('jerSupervisores').innerHTML = supervisores.map(s => {
        const equipo = vendedores.filter(v => v.supervisor_id === s.id);
        const libres = vendedores.filter(v => v.supervisor_id !== s.id);
        return `<div class="card mb-3">
          <div class="card-header card-header-custom d-flex justify-content-between align-items-center flex-wrap gap-2">
            <span><i class="bi bi-diagram-3 me-2"></i>${esc(s.nombre || s.usuario)} <small class="text-muted ms-1">${esc(s.usuario || '')}</small></span>
            <span class="small">${equipo.length} vendedor(es) a cargo</span></div>
          <div class="card-body">
            <ul class="list-group mb-3">${equipo.map(v => `<li class="list-group-item d-flex justify-content-between align-items-center gap-2">
                <span><strong>${esc(v.nombre || v.usuario)}</strong> <small class="text-muted ms-1">${detalle(v)}</small></span>
                <button type="button" class="btn btn-outline-secondary btn-sm" data-jer="quitar" data-id="${v.id}" data-sup="${s.id}">Quitar</button></li>`).join('')
                || '<li class="list-group-item text-muted">Sin vendedores asignados.</li>'}</ul>
            <div class="input-group">
              <select class="form-select" aria-label="Vendedor a asignar"><option value="">Asignar un vendedor...</option>
                ${libres.map(v => `<option value="${v.id}">${esc(etiquetaUsuario(v))}${v.supervisor_id ? ` — hoy con ${esc(nombre(v.supervisor_id))}` : ''}</option>`).join('')}</select>
              <button type="button" class="btn btn-gold" data-jer="asignar" data-sup="${s.id}">Asignar</button>
            </div>
            <div class="text-end mt-2"><button type="button" class="btn btn-link btn-sm text-danger p-0" data-jer="degradar" data-id="${s.id}">Quitar rol de supervisor</button></div>
          </div></div>`;
    }).join('') || '<div class="card mb-3"><div class="card-body text-muted">Todavía no hay supervisores. Cree uno o convierta a un usuario existente.</div></div>';
    const sin = vendedores.filter(v => !v.supervisor_id);
    $('jerSinCuenta').textContent = `${sin.length} de ${vendedores.length}`;
    $('jerSinSupervisor').innerHTML = sin.length
        ? `<div class="d-flex flex-wrap gap-2">${sin.map(v => `<span class="badge text-bg-light">${esc(v.nombre || v.usuario)}</span>`).join('')}</div>`
        : '<span class="text-muted small">Todos los vendedores tienen supervisor.</span>';
}

// ---------------------------------------------------------------- caja menor (efectivo de cada usuario)
// Entradas: ventas en efectivo (automáticas) y manuales. Salidas: liquidación / entrega a oficina, gastos...
let cajaMovs = [], cajaSaldos = [];
const ORIGEN_CAJA = { VENTA: 'venta en efectivo', PAGO: 'cobro en efectivo', MANUAL: 'manual', CUADRE: 'cuadre de caja' };
const cajaUsuarioElegido = () => veEquipo() ? $('cajaUsuario').value : perfil.id;   // '' = todas las cajas
const puedeMoverCaja = uid => !!uid && (esAdmin() || uid === perfil.id);
const nombreCaja = uid => uid === perfil?.id ? (perfil.nombre || perfil.usuario) : (nombreUsuario(uid) || cajaSaldos.find(s => s.usuario_id === uid)?.usuario || '');

function registrarCaja() {
    $('caja-tab').addEventListener('shown.bs.tab', loadCaja);
    $('cajaDesde').value = hoyISO().slice(0, 8) + '01';   // por defecto, el mes actual
    registrarCuadreCaja();
    $('cajaUsuario').addEventListener('change', loadCaja);
    ['cajaDesde', 'cajaHasta'].forEach(id => $(id).addEventListener('change', renderCaja));
    $('cajaForm').addEventListener('submit', guardarMovimientoCaja);
    $('cajaLiquidar').addEventListener('click', prepararLiquidacion);
    $('cajaExportar').addEventListener('click', exportarCaja);
    $('cajaResumenBody').addEventListener('click', e => {
        const tr = e.target.closest('tr[data-id]');
        if (tr) { $('cajaUsuario').value = tr.dataset.id; loadCaja(); }
    });
    $('cajaSolBody').addEventListener('click', e => { const b = e.target.closest('.caja-sol'); if (b) accionSolicitudCaja(Number(b.dataset.id), b.dataset.accion); });
    $('cajaBody').addEventListener('click', e => {
        const b = e.target.closest('.caja-borrar');
        if (b) eliminarMovimientoCaja(Number(b.dataset.id));
    });
    // Venta: aviso según la forma de pago
    $('formaPago').addEventListener('change', notaFormaPago);
    notaFormaPago();
}

function notaFormaPago() {
    $('formaPagoNota').textContent = $('formaPago').value === 'EFECTIVO'
        ? 'El cliente paga al momento: el pago queda registrado (método EFECTIVO) y el total entra a la caja menor de quien registra la venta.'
        : 'El cliente queda debiendo el total; los abonos se registran en Pagos.';
}

// Lista "Caja de": el admin ve todas; el supervisor, la suya y las de su equipo
function prepararUsuariosCaja() {
    if (!veEquipo()) return;
    const v = $('cajaUsuario').value;
    const lista = perfiles.filter(p => p.activo && (esAdmin() || p.id === perfil.id || p.supervisor_id === perfil.id));
    $('cajaUsuario').innerHTML = `<option value="">${esAdmin() ? 'Todas las cajas' : 'Todo mi equipo'}</option>`
        + lista.map(p => `<option value="${p.id}">${esc(p.nombre || p.usuario)}${p.id === perfil.id ? ' (mi caja)' : ''}</option>`).join('');
    $('cajaUsuario').value = lista.some(p => p.id === v) ? v : '';
}

function loadCaja() {
    run(async () => {
        if (veEquipo() && !perfiles.length) await cargarPerfiles();
        prepararUsuariosCaja();
        const uid = cajaUsuarioElegido();
        const [saldos, movs] = await Promise.all([
            sb.from('caja_menor_saldos').select('*').then(ok),
            fetchAll(() => { let q = sb.from('caja_menor_detalle').select('*'); if (uid) q = q.eq('usuario_id', uid); return q.order('fecha').order('id'); }),
            sb.from('cuadres_caja').select('*').order('created_at', { ascending: false }).then(r => r.error ? [] : r.data),
        ]).then(([s, m, c]) => { cajaCuadres = c; return [s, m]; });
        await cargarSolicitudesCaja(uid);
        // Cajas que le corresponden a quien mira (las demás salen en 0 por los permisos)
        cajaSaldos = saldos.filter(s => esAdmin() ? (num(s.movimientos) > 0 || s.usuario_id === perfil.id)
            : esSupervisor() ? (s.usuario_id === perfil.id || perfiles.some(p => p.id === s.usuario_id && p.supervisor_id === perfil.id))
            : s.usuario_id === perfil.id)
            .sort((a, b) => num(b.saldo) - num(a.saldo) || String(a.usuario).localeCompare(b.usuario));
        cajaMovs = movs;
        if (!$('cajaFecha').value) $('cajaFecha').value = hoyISO();
        renderCaja();
    });
}

const saldoCaja = uid => cajaSaldos.filter(s => !uid || s.usuario_id === uid).reduce((t, s) => t + num(s.saldo), 0);

function movimientosCajaFiltrados() {
    const desde = $('cajaDesde').value, hasta = $('cajaHasta').value;
    // Saldo acumulado por caja, de más antiguo a más reciente (sobre todos los movimientos cargados)
    const acum = {};
    const conSaldo = cajaMovs.map(m => {
        acum[m.usuario_id] = (acum[m.usuario_id] || 0) + (m.tipo === 'ENTRADA' ? num(m.valor) : -num(m.valor));
        return { ...m, saldo: acum[m.usuario_id] };
    });
    return conSaldo.filter(m => (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta)).reverse();
}

function renderCaja() {
    const uid = cajaUsuarioElegido(), todas = !uid;
    const d = movimientosCajaFiltrados();
    const desde = $('cajaDesde').value, hasta = $('cajaHasta').value;
    const periodo = desde || hasta ? `(${desde ? 'desde ' + fmtFecha(desde) : ''}${desde && hasta ? ' ' : ''}${hasta ? 'hasta ' + fmtFecha(hasta) : ''})` : '(todo el historial)';
    const fila = (a, b) => `<div class="fila"><span>${a}</span><b>${b}</b></div>`;

    // Indicadores
    const saldo = saldoCaja(uid);
    $('cajaAlcance').textContent = todas ? (esAdmin() ? '(todas las cajas)' : '(mi equipo)') : `(${nombreCaja(uid)})`;
    $('cajaSaldo').textContent = fmtQ(saldo);
    $('cajaSaldo').classList.toggle('saldo-negativo', saldo < -0.005);
    $('cajaSaldoSub').innerHTML = todas ? fila('Cajas con efectivo', cajaSaldos.filter(s => num(s.saldo) > 0.005).length) : '';
    const ent = d.filter(m => m.tipo === 'ENTRADA'), sal = d.filter(m => m.tipo === 'SALIDA');
    const suma = l => l.reduce((t, m) => t + num(m.valor), 0);
    $('cajaPeriodoTxt1').textContent = periodo; $('cajaPeriodoTxt2').textContent = periodo;
    $('cajaEntradas').textContent = fmtQ(suma(ent));
    const porOrigen = o => ent.filter(m => m.origen === o);
    $('cajaEntradasSub').innerHTML = fila('Ventas en efectivo', `${porOrigen('VENTA').length} · ${fmtQ(suma(porOrigen('VENTA')))}`)
        + fila('Cobros en efectivo', `${porOrigen('PAGO').length} · ${fmtQ(suma(porOrigen('PAGO')))}`)
        + fila('Entradas manuales', `${porOrigen('MANUAL').length} · ${fmtQ(suma(porOrigen('MANUAL')))}`);
    $('cajaSalidas').textContent = fmtQ(suma(sal));
    $('cajaSalidasSub').innerHTML = fila('Movimientos', sal.length);

    // Resumen por usuario (cuando se ven todas)
    $('cajaResumenBox').classList.toggle('d-none', !(todas && veEquipo()));
    if (todas && veEquipo()) {
        $('cajaResumenBody').innerHTML = cajaSaldos.map(s => { const dc = desdeCuadre(s.usuario_id); return `<tr data-id="${s.usuario_id}" style="cursor:pointer">
            <td class="fw-semibold">${esc(s.usuario)}${s.usuario_id === perfil.id ? ' <span class="badge text-bg-light">mi caja</span>' : ''}</td><td>${esc(s.tienda)}</td>
            <td>${dc.ult ? fmtFecha(dc.ult.fecha) : '<span class="text-muted">Nunca</span>'}</td>
            <td class="num">${fmtQ(dc.entradas)}</td><td class="num">${fmtQ(dc.salidas)}</td>
            <td class="num fw-semibold ${num(s.saldo) < -0.005 ? 'saldo-negativo' : ''}">${fmtQ(s.saldo)}</td><td>${fmtFecha(s.ultimo_movimiento)}</td></tr>`; }).join('')
            || '<tr><td colspan="7" class="text-muted">Todavía no hay movimientos de caja.</td></tr>';
    }

    // Formulario: solo en la caja propia (o cualquiera, el admin)
    const puede = puedeMoverCaja(uid);
    $('cajaForm').querySelectorAll('input, select, button').forEach(el => el.disabled = !puede);
    $('cajaSoloLectura').classList.toggle('d-none', puede);
    $('cajaSoloLectura').textContent = todas ? 'Elija la caja de un usuario (arriba o en la tabla) para registrarle un movimiento.'
        : 'Solo puede consultar esta caja. Los movimientos los registra su dueño o el administrador.';
    $('cajaFormDe').textContent = puede && uid !== perfil.id ? `· en la caja de ${nombreCaja(uid)}` : '';

    // Movimientos
    $('cajaHead').innerHTML = `<tr><th>Fecha</th>${todas ? '<th>Caja de</th>' : ''}<th>Movimiento</th><th>Concepto</th><th>Observaciones</th>
        <th class="num">Entrada</th><th class="num">Salida</th>${todas ? '' : '<th class="num">Saldo</th>'}<th>Registró</th><th></th></tr>`;
    $('cajaBody').innerHTML = d.map(m => {
        const borrable = m.origen === 'MANUAL' && esAdmin();
        return `<tr><td>${fmtFecha(m.fecha)}</td>${todas ? `<td>${esc(m.usuario)}</td>` : ''}
            <td><span class="badge ${m.tipo === 'ENTRADA' ? 'text-bg-success' : 'text-bg-secondary'}">${m.tipo === 'ENTRADA' ? 'Entrada' : 'Salida'}</span>
                <span class="small text-muted ms-1">${ORIGEN_CAJA[m.origen] || 'manual'}</span></td>
            <td>${esc(m.concepto)}${m.pedido_id && m.origen === 'VENTA' ? '' : ''}</td><td class="small text-muted">${esc(m.observaciones)}</td>
            <td class="num">${m.tipo === 'ENTRADA' ? fmtQ(m.valor) : ''}</td><td class="num">${m.tipo === 'SALIDA' ? fmtQ(m.valor) : ''}</td>
            ${todas ? '' : `<td class="num fw-semibold ${m.saldo < -0.005 ? 'saldo-negativo' : ''}">${fmtQ(m.saldo)}</td>`}
            <td class="small">${esc(m.registrado_por)}</td>
            <td class="text-end">${borrable ? `<button type="button" class="btn btn-outline-danger btn-sm caja-borrar" data-id="${m.id}" title="Eliminar"><i class="bi bi-trash"></i></button>` : ''}</td></tr>`;
    }).join('') || `<tr><td colspan="10" class="text-muted">Sin movimientos${desde || hasta ? ' en esas fechas' : ''}.</td></tr>`;
    $('cajaInfo').textContent = `${d.length} movimiento(s)`;
    $('cajaCuadrar').disabled = !uid;
    $('cajaNotaAprob').classList.toggle('d-none', esAdmin());
    renderCuadresCaja();
}

function guardarMovimientoCaja(e) {
    e.preventDefault();
    const uid = cajaUsuarioElegido();
    if (!puedeMoverCaja(uid)) { showAlert('Elija la caja de un usuario para registrar el movimiento.', 'warning'); return; }
    const d = {
        usuario_id: uid, tipo: $('cajaTipo').value, fecha: $('cajaFecha').value,
        valor: Math.round(num($('cajaValor').value) * 100) / 100,
        concepto: normalizarNombre($('cajaConcepto').value), observaciones: $('cajaObs').value.trim() || null,
    };
    if (!(d.valor > 0)) { $('cajaValor').reportValidity(); return; }
    const actual = saldoCaja(uid);
    if (d.tipo === 'SALIDA' && d.valor > actual + 0.005
        && !confirm(`La salida (${fmtQ(d.valor)}) es mayor que el efectivo en caja (${fmtQ(actual)}). ¿Registrarla de todas formas?`)) return;
    if (!esAdmin()) {   // el vendedor registra una solicitud: el administrador la aprueba
        run(async () => {
            const { usuario_id, tipo, fecha, valor, concepto, observaciones } = d;
            ok(await sb.from('caja_solicitudes').insert({ usuario_id, tipo, fecha, valor, concepto, observaciones }));
            showAlert(`${tipo === 'SALIDA' ? 'Salida' : 'Entrada'} de ${fmtQ(valor)} enviada al administrador para su aprobación. No afecta la caja hasta que la apruebe.`, 'info');
            ['cajaValor', 'cajaObs', 'cajaConcepto'].forEach(id => $(id).value = '');
            loadCaja();
        });
        return;
    }
    run(async () => {
        ok(await sb.from('caja_menor').insert(d));
        showAlert(`${d.tipo === 'SALIDA' ? 'Salida' : 'Entrada'} de ${fmtQ(d.valor)} registrada en la caja de ${nombreCaja(uid)}. Efectivo en caja: ${fmtQ(actual + (d.tipo === 'SALIDA' ? -d.valor : d.valor))}`, 'success');
        ['cajaValor', 'cajaObs', 'cajaConcepto'].forEach(id => $(id).value = '');
        loadCaja();
    });
}

// ---- Cuadre (arqueo) de caja: el admin cuenta el efectivo; la caja queda en cero
let cajaCuadres = [], cuadreModal;

function registrarCuadreCaja() {
    cuadreModal = new bootstrap.Modal($('cuadreCajaModal'));
    $('cajaCuadrar').addEventListener('click', abrirCuadreCaja);
    $('cuadreContado').addEventListener('input', difCuadre);
    $('cuadreGuardar').addEventListener('click', guardarCuadreCaja);
    $('cajaCuadresBody').addEventListener('click', e => { const b = e.target.closest('.cuadre-anular'); if (b) anularCuadreCaja(Number(b.dataset.id)); });
    $('intVendExcel').addEventListener('click', exportarResumenVendedores);
    $('intInvExcel').addEventListener('click', exportarCuadreInventario);
    $('cxcExcel').addEventListener('click', exportarCuentasPorCobrar);
    $('mapaMedida').addEventListener('change', renderMapa);
    $('mapaExcel').addEventListener('click', exportarMapa);
    $('intIrCaja').addEventListener('click', () => bootstrap.Tab.getOrCreateInstance($('caja-tab')).show());
}

function difCuadre() {
    const sis = saldoCaja(cajaUsuarioElegido()), cont = $('cuadreContado').value === '' ? null : num($('cuadreContado').value);
    if (cont === null) { $('cuadreDif').textContent = '—'; $('cuadreDif').className = ''; return; }
    const d = Math.round((cont - sis) * 100) / 100;
    $('cuadreDif').textContent = Math.abs(d) < 0.005 ? 'Cuadra' : `${d > 0 ? 'Sobrante' : 'Faltante'} ${fmtQ(Math.abs(d))}`;
    $('cuadreDif').className = Math.abs(d) < 0.005 ? 'text-success' : d > 0 ? 'text-primary' : 'text-danger';
}

function abrirCuadreCaja() {
    const uid = cajaUsuarioElegido();
    if (!esAdmin()) return;
    if (!uid) { showAlert('Elija la caja de un usuario (arriba o en la tabla "Caja por usuario") para cuadrarla.', 'warning'); return; }
    $('cuadreCajaTitulo').textContent = `Cuadrar caja de ${nombreCaja(uid)}`;
    $('cuadreSistema').textContent = fmtQ(saldoCaja(uid));
    $('cuadreContado').value = ''; $('cuadreObs').value = ''; $('cuadreFecha').value = hoyISO();
    difCuadre();
    cuadreModal.show();
    setTimeout(() => $('cuadreContado').focus(), 300);
}

function guardarCuadreCaja() {
    const uid = cajaUsuarioElegido();
    if ($('cuadreContado').value === '' || num($('cuadreContado').value) < 0) { showAlert('Escriba el efectivo contado (puede ser 0).', 'warning'); $('cuadreContado').focus(); return; }
    const cont = Math.round(num($('cuadreContado').value) * 100) / 100, sis = saldoCaja(uid), d = Math.round((cont - sis) * 100) / 100;
    if (!confirm(`¿Registrar el cuadre de la caja de ${nombreCaja(uid)}?\n\nSegún sistema: ${fmtQ(sis)}\nContado: ${fmtQ(cont)}\n${Math.abs(d) < 0.005 ? 'Cuadra.' : `${d > 0 ? 'Sobrante' : 'Faltante'}: ${fmtQ(Math.abs(d))}`}\n\nLa caja queda en Q 0.00.`)) return;
    run(async () => {
        ok(await sb.rpc('cuadrar_caja', { p_usuario: uid, p_contado: cont, p_fecha: $('cuadreFecha').value || null, p_observaciones: $('cuadreObs').value.trim() || null }));
        cuadreModal.hide();
        showAlert(`Caja de ${nombreCaja(uid)} cuadrada${Math.abs(d) < 0.005 ? '' : ` con ${d > 0 ? 'sobrante' : 'faltante'} de ${fmtQ(Math.abs(d))}`}. Queda en Q 0.00.`, 'success');
        loadCaja();
    });
}

function anularCuadreCaja(id) {
    const c = cajaCuadres.find(x => x.id === id);
    if (!c || !confirm(`¿Anular el cuadre N° ${id} (${fmtFecha(c.fecha)}, contado ${fmtQ(c.contado)})?\n\nSe borran su entrega y su diferencia: la caja vuelve a tener ese efectivo.`)) return;
    run(async () => {
        ok(await sb.rpc('anular_cuadre_caja', { p_id: id }));
        showAlert(`Cuadre N° ${id} anulado`, 'success');
        loadCaja();
    });
}

// Último cuadre de una caja y lo que se movió desde entonces
function desdeCuadre(uid) {
    const ult = cajaCuadres.find(c => c.usuario_id === uid);   // vienen del más reciente al más antiguo
    const movs = cajaMovs.filter(m => m.usuario_id === uid && m.origen !== 'CUADRE' && (!ult || m.created_at > ult.created_at));
    const s = t => movs.filter(m => m.tipo === t).reduce((a, m) => a + num(m.valor), 0);
    return { ult, entradas: s('ENTRADA'), salidas: s('SALIDA') };
}

function renderCuadresCaja() {
    const uid = cajaUsuarioElegido();
    const lista = cajaCuadres.filter(c => !uid || c.usuario_id === uid);
    $('cajaCuadresBox').classList.toggle('d-none', !veEquipo() || !lista.length);
    $('cajaCuadresBody').innerHTML = lista.map(c => `<tr><td>${c.id}</td><td>${fmtFecha(c.fecha)}</td><td>${esc(nombreCaja(c.usuario_id))}</td>
        <td class="num">${fmtQ(c.saldo_sistema)}</td><td class="num">${fmtQ(c.contado)}</td>
        <td class="num ${num(c.diferencia) < -0.005 ? 'text-danger fw-semibold' : num(c.diferencia) > 0.005 ? 'text-primary fw-semibold' : ''}">${Math.abs(num(c.diferencia)) < 0.005 ? 'Cuadra' : (num(c.diferencia) > 0 ? '+' : '') + fmtQ(c.diferencia)}</td>
        <td class="small">${esc(c.observaciones)}</td><td class="small">${esc(nombreUsuario(c.creado_por) || '')}</td>
        <td class="text-end">${esAdmin() ? `<button type="button" class="btn btn-outline-danger btn-sm cuadre-anular" data-id="${c.id}" title="Anular cuadre" aria-label="Anular cuadre ${c.id}"><i class="bi bi-x-circle"></i></button>` : ''}</td></tr>`).join('');
}

// ---- Solicitudes de caja: los vendedores registran, el administrador aprueba
let cajaSolicitudes = [];
async function cargarSolicitudesCaja(uid) {
    const hace30 = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    let q = sb.from('caja_solicitudes_detalle').select('*').order('created_at', { ascending: false });
    if (uid) q = q.eq('usuario_id', uid);
    const { data, error } = await q;
    cajaSolicitudes = error ? [] : data.filter(s => s.estado === 'PENDIENTE' || (!esAdmin() && String(s.created_at).slice(0, 10) >= hace30));
    if (!esAdmin()) {
        let qp = sb.from('pagos_detalle').select('*').eq('metodo_pago', 'EFECTIVO').eq('caja_aprobacion', true).gte('fecha_pago', hace30);
        if (uid) qp = qp.eq('creado_por', uid);
        const { data: cob } = await qp;
        cajaSolicitudes = [...cajaSolicitudes, ...(cob || []).filter(p => !String(p.observaciones || '').startsWith('Venta en efectivo'))
            .map(p => ({ ...pagoComoMovimiento(p), usuario: p.registrado_por }))];
    }
    renderSolicitudesCaja();
}

function renderSolicitudesCaja() {
    const pend = cajaSolicitudes.filter(s => s.estado === 'PENDIENTE');
    $('cajaSolBox').classList.toggle('d-none', !cajaSolicitudes.length);
    $('cajaSolCuenta').textContent = pend.length ? `${pend.length} pendiente(s) · ${fmtQ(pend.reduce((t, s) => t + num(s.valor), 0))}` : '';
    const badge = { PENDIENTE: 'text-bg-warning', APROBADO: 'text-bg-success', RECHAZADO: 'text-bg-danger' };
    $('cajaSolBody').innerHTML = cajaSolicitudes.map(s => `<tr><td>${fmtFecha(s.fecha)}</td><td>${esc(s.usuario)}</td>
        <td>${s.kind === 'pago' ? '<span class="badge text-bg-info">Cobro</span>' : `<span class="badge ${s.tipo === 'ENTRADA' ? 'text-bg-success' : 'text-bg-secondary'}">${s.tipo === 'ENTRADA' ? 'Entrada' : 'Salida'}</span>`}</td>
        <td>${esc(s.concepto)}</td><td class="small text-muted">${esc(s.observaciones)}${s.nota ? `<div class="text-danger">${esc(s.nota)}</div>` : ''}</td>
        <td class="num fw-semibold">${fmtQ(s.valor)}</td><td class="small">${esc(s.registrado_por)}</td>
        <td><span class="badge ${badge[s.estado]}">${s.estado === 'PENDIENTE' ? 'Por aprobar' : s.estado === 'APROBADO' ? 'Aprobado' : 'Rechazado'}</span></td>
        <td class="text-end text-nowrap">${s.estado !== 'PENDIENTE' || s.kind === 'pago' ? '' : esAdmin()
            ? `<button type="button" class="btn btn-success btn-sm caja-sol" data-id="${s.id}" data-accion="aprobar" title="Aprobar" aria-label="Aprobar movimiento"><i class="bi bi-check-lg"></i></button>
               <button type="button" class="btn btn-outline-danger btn-sm caja-sol" data-id="${s.id}" data-accion="rechazar" title="Rechazar" aria-label="Rechazar movimiento"><i class="bi bi-x-lg"></i></button>`
            : `<button type="button" class="btn btn-outline-danger btn-sm caja-sol" data-id="${s.id}" data-accion="borrar" title="Eliminar solicitud" aria-label="Eliminar solicitud"><i class="bi bi-trash"></i></button>`}</td></tr>`).join('');
    if (esAdmin()) actualizarBadgeCaja();
}

function badgeCaja(n) {
    $('badgeAprobMenu').textContent = n || '';
    $('badgeAprobMenu').classList.toggle('d-none', !n);
}

async function actualizarBadgeCaja() {
    if (!esAdmin()) return;
    const [{ data: m }, { data: c }] = await Promise.all([
        sb.from('caja_solicitudes').select('id').eq('estado', 'PENDIENTE'),
        sb.from('pagos_detalle').select('id,creado_por,observaciones').eq('metodo_pago', 'EFECTIVO').eq('caja_aprobacion', true).eq('estado_verificacion', 'PENDIENTE'),
    ]);
    const admins = new Set(perfiles.filter(p => p.rol === 'admin').map(p => p.id));
    badgeCaja((m || []).length + (c || []).filter(p => !admins.has(p.creado_por) && !String(p.observaciones || '').startsWith('Venta en efectivo')).length);
}

function accionSolicitudCaja(id, accion) {
    const s = cajaSolicitudes.find(x => x.id === id);
    if (!s) return;
    const desc = `${s.tipo === 'ENTRADA' ? 'entrada' : 'salida'} de ${fmtQ(s.valor)} en la caja de ${s.usuario} (${s.concepto || 'sin concepto'})`;
    let nota = null;
    if (accion === 'aprobar' && !confirm(`¿Aprobar la ${desc}?\n\nEl movimiento pasa a la caja.`)) return;
    if (accion === 'rechazar') { nota = prompt(`Motivo del rechazo de la ${desc}:`); if (!nota || !nota.trim()) return; }
    if (accion === 'borrar' && !confirm(`¿Eliminar su solicitud de ${desc}?`)) return;
    run(async () => {
        if (accion === 'borrar') ok(await sb.from('caja_solicitudes').delete().eq('id', id));
        else ok(await sb.rpc('revisar_movimiento_caja', { p_id: id, p_aprobar: accion === 'aprobar', p_nota: nota }));
        showAlert(accion === 'aprobar' ? `Aprobado: ${desc}` : accion === 'rechazar' ? 'Movimiento rechazado' : 'Solicitud eliminada', 'success');
        loadCaja();
    });
}

// ---- Módulo del administrador: aprobar movimientos de efectivo de los vendedores
let apFilas = [], apSaldos = {};
function registrarAprobacionCaja() {
    $('aprobcaja-tab').addEventListener('shown.bs.tab', cargarAprobacionCaja);
    ['apEstado', 'apTipo', 'apCaja', 'apDesde', 'apHasta'].forEach(id => $(id).addEventListener('change', cargarAprobacionCaja));
    $('apActualizar').addEventListener('click', cargarAprobacionCaja);
    $('apTodos').addEventListener('change', e => { document.querySelectorAll('#apBody .ap-sel').forEach(c => c.checked = e.target.checked); apSeleccion(); });
    $('apBody').addEventListener('change', e => { if (e.target.classList.contains('ap-sel')) apSeleccion(); });
    $('apBody').addEventListener('click', e => {
        const b = e.target.closest('.ap-accion'); if (b) revisarCaja([b.dataset.k], b.dataset.accion === 'aprobar');
        const c = e.target.closest('.ap-comp'); if (c) verComprobanteEnPestana(c.dataset.ruta);
    });
    $('apAprobarSel').addEventListener('click', () => revisarCaja(apSeleccionados(), true));
    $('apRechazarSel').addEventListener('click', () => revisarCaja(apSeleccionados(), false));
}

const apSeleccionados = () => [...document.querySelectorAll('#apBody .ap-sel:checked')].map(c => c.dataset.k);
const ESTADO_PAGO = { PENDIENTE: 'PENDIENTE', VALIDADO: 'APROBADO', RECHAZADO: 'RECHAZADO' };
// Cobro en efectivo (pago) con la misma forma que un movimiento de caja
const pagoComoMovimiento = p => ({ k: `pago:${p.id}`, kind: 'pago', id: p.id, fecha: p.fecha_pago, usuario_id: p.creado_por, usuario: p.registrado_por,
    tienda: perfiles.find(x => x.id === p.creado_por)?.tienda || '', tipo: 'ENTRADA',
    concepto: `Cobro en efectivo · ${p.cliente || ''}${p.envio ? ` · envío ${p.envio}` : ''}${p.boleta ? ` · boleta ${p.boleta}` : ''}`,
    observaciones: p.observaciones, valor: p.valor_pagado, estado: ESTADO_PAGO[p.estado_verificacion] || p.estado_verificacion,
    registrado_por: p.registrado_por, revisado_por_nombre: p.verificado_por_nombre, revisado_en: p.verificado_en, nota: p.nota_verificacion,
    created_at: p.created_at, comprobante: p.comprobante });
function apSeleccion() {
    const n = apSeleccionados().length;
    $('apAprobarSel').disabled = !n; $('apRechazarSel').disabled = !n;
    $('apAprobarSel').innerHTML = `<i class="bi bi-check2-all me-1"></i> Aprobar seleccionados${n ? ` (${n})` : ''}`;
}

function cargarAprobacionCaja() {
    run(async () => {
        if (!perfiles.length) await cargarPerfiles();
        if ($('apCaja').options.length <= 1) {
            $('apCaja').innerHTML = '<option value="">Todas las cajas</option>' + perfiles.filter(p => p.activo && p.rol !== 'admin')
                .map(p => `<option value="${p.id}">${esc(p.nombre || p.usuario)}</option>`).join('');
        }
        let q = sb.from('caja_solicitudes_detalle').select('*').order('created_at', { ascending: false });
        if ($('apEstado').value) q = q.eq('estado', $('apEstado').value);
        if ($('apCaja').value) q = q.eq('usuario_id', $('apCaja').value);
        if ($('apDesde').value) q = q.gte('fecha', $('apDesde').value);
        if ($('apHasta').value) q = q.lte('fecha', $('apHasta').value);
        // Cobros en efectivo nuevos de vendedores (los de administradores entran directo)
        const estPago = { PENDIENTE: 'PENDIENTE', APROBADO: 'VALIDADO', RECHAZADO: 'RECHAZADO' }[$('apEstado').value];
        let qp = sb.from('pagos_detalle').select('*').eq('metodo_pago', 'EFECTIVO').eq('caja_aprobacion', true).order('created_at', { ascending: false });
        if (estPago) qp = qp.eq('estado_verificacion', estPago);
        if ($('apCaja').value) qp = qp.eq('creado_por', $('apCaja').value);
        if ($('apDesde').value) qp = qp.gte('fecha_pago', $('apDesde').value);
        if ($('apHasta').value) qp = qp.lte('fecha_pago', $('apHasta').value);
        const tipo = $('apTipo').value;
        const [filas, pagos, saldos] = await Promise.all([
            tipo === 'pago' ? [] : q.then(r => { if (r.error) throw new Error(/caja_solicitudes/.test(r.error.message) ? 'Falta ejecutar el script 42 en Supabase.' : r.error.message); return r.data; }),
            tipo === 'mov' ? [] : qp.then(r => { if (r.error) throw new Error(/caja_aprobacion/.test(r.error.message) ? 'Falta ejecutar el script 43 en Supabase.' : r.error.message); return r.data; }),
            sb.from('caja_menor_saldos').select('usuario_id,saldo').then(ok),
        ]);
        const admins = new Set(perfiles.filter(p => p.rol === 'admin').map(p => p.id));
        apFilas = [...filas.map(s => ({ ...s, k: `mov:${s.id}`, kind: 'mov' })),
                   ...pagos.filter(p => !admins.has(p.creado_por) && !(String(p.observaciones || '').startsWith('Venta en efectivo'))).map(pagoComoMovimiento)]
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        apSaldos = Object.fromEntries(saldos.map(s => [s.usuario_id, num(s.saldo)]));
        renderAprobacionCaja();
        actualizarBadgeCaja();
    });
}

function renderAprobacionCaja() {
    const pend = apFilas.filter(s => s.estado === 'PENDIENTE');
    const suma = (l, t) => l.filter(s => s.tipo === t).reduce((a, s) => a + num(s.valor), 0);
    const tarjeta = (t, v, sub, icono) => `<div class="col-6 col-lg-3"><div class="card kpi h-100"><div class="card-body py-3">
        <div class="kpi-titulo"><i class="bi bi-${icono}"></i> ${t}</div><div class="kpi-valor">${v}</div><div class="kpi-sub">${sub}</div></div></div></div>`;
    $('apResumen').innerHTML = tarjeta('Por aprobar', pend.length, `${new Set(pend.map(s => s.usuario_id)).size} caja(s)`, 'hourglass-split')
        + tarjeta('Salidas por aprobar', fmtQ(suma(pend, 'SALIDA')), 'rebajan la caja al aprobar', 'arrow-up-circle')
        + tarjeta('Entradas por aprobar', fmtQ(suma(pend, 'ENTRADA')), 'suman a la caja al aprobar', 'arrow-down-circle')
        + tarjeta('En la lista', apFilas.length, $('apEstado').selectedOptions[0].textContent.toLowerCase(), 'list-check');
    const badge = { PENDIENTE: 'text-bg-warning', APROBADO: 'text-bg-success', RECHAZADO: 'text-bg-danger' };
    $('apBody').innerHTML = apFilas.map(s => { const p = s.estado === 'PENDIENTE', saldo = apSaldos[s.usuario_id] ?? 0;
        const queda = s.tipo === 'SALIDA' ? saldo - num(s.valor) : saldo + num(s.valor);
        return `<tr><td>${p ? `<input class="form-check-input ap-sel" type="checkbox" data-k="${s.k}" aria-label="Seleccionar">` : ''}</td>
        <td>${fmtFecha(s.fecha)}<div class="small text-muted">${fmtFechaHora(s.created_at)}</div></td>
        <td class="fw-semibold">${esc(s.usuario)}<div class="small text-muted">${esc(s.tienda)}</div></td>
        <td>${s.kind === 'pago' ? '<span class="badge text-bg-info">Cobro en efectivo</span>' : `<span class="badge ${s.tipo === 'ENTRADA' ? 'text-bg-success' : 'text-bg-secondary'}">${s.tipo === 'ENTRADA' ? 'Entrada' : 'Salida'}</span>`}</td>
        <td>${esc(s.concepto)}${s.comprobante ? ` <button type="button" class="btn btn-link btn-sm p-0 ap-comp" data-ruta="${esc(s.comprobante)}" title="Ver comprobante"><i class="bi bi-paperclip"></i></button>` : ''}</td><td class="small text-muted">${esc(s.observaciones)}</td>
        <td class="num fw-semibold">${fmtQ(s.valor)}</td>
        <td class="num">${fmtQ(saldo)}${p ? `<div class="small ${queda < -0.005 ? 'text-danger' : 'text-muted'}">queda ${fmtQ(queda)}</div>` : ''}</td>
        <td class="small">${esc(s.registrado_por)}</td>
        <td><span class="badge ${badge[s.estado]}">${p ? 'Por aprobar' : s.estado === 'APROBADO' ? 'Aprobado' : 'Rechazado'}</span>
            ${!p ? `<div class="small text-muted">${esc(s.revisado_por_nombre || '')} ${s.revisado_en ? fmtFechaHora(s.revisado_en) : ''}</div>${s.nota ? `<div class="small text-danger">${esc(s.nota)}</div>` : ''}` : ''}</td>
        <td class="text-end text-nowrap">${p ? `<button type="button" class="btn btn-success btn-sm ap-accion" data-k="${s.k}" data-accion="aprobar" title="Aprobar" aria-label="Aprobar"><i class="bi bi-check-lg"></i></button>
            <button type="button" class="btn btn-outline-danger btn-sm ap-accion" data-k="${s.k}" data-accion="rechazar" title="Rechazar" aria-label="Rechazar"><i class="bi bi-x-lg"></i></button>` : ''}</td></tr>`; }).join('')
        || '<tr><td colspan="11" class="text-muted">No hay movimientos con estos filtros.</td></tr>';
    $('apCuenta').textContent = `· ${apFilas.length}`;
    $('apTodos').checked = false;
    apSeleccion();
}

function revisarCaja(ids, aprobar) {
    const lista = apFilas.filter(s => ids.includes(s.k) && s.estado === 'PENDIENTE');
    if (!lista.length) return;
    const total = lista.reduce((t, s) => t + (s.tipo === 'SALIDA' ? -1 : 1) * num(s.valor), 0);
    let nota = null;
    if (aprobar) {
        if (!confirm(`¿Aprobar ${lista.length} movimiento(s)?\n\n${lista.slice(0, 10).map(s => `• ${s.usuario}: ${s.kind === 'pago' ? 'cobro' : s.tipo === 'SALIDA' ? 'salida' : 'entrada'} ${fmtQ(s.valor)} (${s.concepto || 'sin concepto'})`).join('\n')}${lista.length > 10 ? '\n…' : ''}\n\nEfecto neto en las cajas: ${fmtQ(total)}`)) return;
    } else {
        nota = prompt(`Motivo del rechazo de ${lista.length} movimiento(s):`);
        if (!nota || !nota.trim()) return;
    }
    run(async () => {
        let n = 0;
        for (const s of lista.filter(x => x.kind === 'mov')) { ok(await sb.rpc('revisar_movimiento_caja', { p_id: s.id, p_aprobar: aprobar, p_nota: nota })); n++; }
        const pagos = lista.filter(x => x.kind === 'pago').map(x => x.id);
        if (pagos.length) n += ok(await sb.rpc('verificar_pagos', { p_ids: pagos, p_estado: aprobar ? 'VALIDADO' : 'RECHAZADO', p_nota: nota }));
        showAlert(aprobar ? `${n} movimiento(s) aprobado(s): ya están en la caja menor.` : `${n} movimiento(s) rechazado(s).`, 'success');
        cargarAprobacionCaja();
    });
}

// Liquidar: salida por todo el efectivo de la caja (se confirma al guardar)
function prepararLiquidacion() {
    const uid = cajaUsuarioElegido();
    if (!puedeMoverCaja(uid)) { showAlert('Elija la caja de un usuario para liquidarla.', 'warning'); return; }
    const actual = saldoCaja(uid);
    if (actual <= 0.005) { showAlert('La caja no tiene efectivo para liquidar.', 'info'); return; }
    $('cajaTipo').value = 'SALIDA';
    $('cajaFecha').value = hoyISO();
    $('cajaValor').value = actual.toFixed(2);
    $('cajaConcepto').value = 'LIQUIDACIÓN · ENTREGA A OFICINA';
    $('cajaObs').focus();
    showAlert(`Salida de ${fmtQ(actual)} preparada. Revise y pulse "Guardar movimiento".`, 'info');
}

function eliminarMovimientoCaja(id) {
    const m = cajaMovs.find(x => x.id === id);
    if (!m || !confirm(`¿Eliminar la ${m.tipo === 'ENTRADA' ? 'entrada' : 'salida'} de ${fmtQ(m.valor)} del ${fmtFecha(m.fecha)} (${m.concepto || 'sin concepto'})?`)) return;
    run(async () => {
        const borrados = ok(await sb.from('caja_menor').delete().eq('id', id).select());
        if (!borrados.length) throw new Error('No se pudo eliminar el movimiento (no tiene permiso o ya no existe).');
        showAlert('Movimiento eliminado', 'success');
        loadCaja();
    });
}

function exportarCaja() {
    const todas = !cajaUsuarioElegido();
    exportarExcel('Caja_menor', 'Caja menor', movimientosCajaFiltrados().map(m => ({
        'Fecha': aFecha(m.fecha), 'Caja de': m.usuario, 'Tienda': m.tienda, 'Movimiento': m.tipo,
        'Origen': (ORIGEN_CAJA[m.origen] || 'manual').toUpperCase(), 'Concepto': m.concepto, 'Pedido': m.pedido_id,
        'Entrada': m.tipo === 'ENTRADA' ? num(m.valor) : null, 'Salida': m.tipo === 'SALIDA' ? num(m.valor) : null,
        ...(todas ? {} : { 'Saldo': m.saldo }), 'Observaciones': m.observaciones, 'Registró': m.registrado_por,
    })));
}

// ---------------------------------------------------------------- comisiones: esquemas por cumplimiento y asignación
const PANEL_COMISIONES = `<div class="tab-pane fade" id="maestro-panel-comisiones">
    <div class="card mb-3">
      <div class="card-header card-header-custom d-flex justify-content-between align-items-center flex-wrap gap-2">
        <span><i class="bi bi-diagram-2 me-2"></i> Esquemas de comisión</span>
        <button type="button" class="btn btn-gold btn-sm" id="esqNuevo"><i class="bi bi-plus-lg"></i> Nuevo esquema</button>
      </div>
      <div class="card-body">
        <p class="small text-muted">Cada tramo dice: desde qué % de cumplimiento de la meta se paga qué % sobre lo <strong>cobrado</strong> (abonos recibidos a sus ventas). <strong>Individual</strong>: sobre lo cobrado y la meta de la persona.
          <strong>Grupal</strong>: sobre lo cobrado por su grupo (ella y quienes la tienen como supervisora) y la <strong>meta grupal</strong> de la supervisora (si es 0, la suma de las metas individuales del grupo). Una persona puede tener varios esquemas: su comisión es la suma.
          Las ventas a clientes <strong>mayoristas</strong> pagan el % de mayoreo y cuentan para el cumplimiento.</p>
        <div class="row g-3" id="esqLista"></div>
      </div>
    </div>
    <div class="card">
      <div class="card-header card-header-custom"><i class="bi bi-person-vcard me-2"></i> Asignación por vendedor</div>
      <div class="card-body">
        <div class="table-responsive"><table class="table table-sm align-middle mb-0">
          <thead class="table-light"><tr><th>Vendedor</th><th style="min-width: 150px">Ingreso</th><th class="text-center">Ve rangos</th><th>Plan individual</th><th>Esquemas</th><th>Supervisor(a)</th><th class="num">Meta individual Q</th><th class="num">Meta grupal Q</th><th class="num">% fijo (sin esquema)</th></tr></thead>
          <tbody id="asigComisiones"></tbody>
        </table></div>
        <div class="form-text"><b>Plan individual</b>: meta y rangos propios de cada vendedor, programados por mes; si lo tiene, reemplaza su % fijo y los esquemas individuales (los grupales se suman). Los cambios se guardan al salir de cada campo. Con varios esquemas la comisión es la suma de cada uno (p. ej. una supervisora que también vende: SUPERVISORA RS + EJECUTIVA DE VENTA). La meta grupal aplica a los esquemas grupales; en 0 se usa la suma de las metas individuales del grupo. Sin esquemas se paga el % fijo.</div>
      </div>
    </div>
    <div class="card mt-3">
      <div class="card-header card-header-custom d-flex justify-content-between align-items-center flex-wrap gap-2"><span><i class="bi bi-stars me-2"></i> Plan de asesoras nuevas (de 0 a 6 meses desde su ingreso)</span>
        <button type="button" class="btn btn-gold btn-sm" data-plan="__NUEVAS__"><i class="bi bi-sliders me-1"></i> Configurar</button></div>
      <div class="card-body"><div id="planNuevasResumen" class="small"></div>
        <div class="form-text">Se aplica solo a las asesoras con fecha de ingreso de hace menos de 6 meses que no tienen plan individual. Al cumplir 6 meses pasan solas a su plan normal (esquemas, % fijo o plan individual).</div></div>
    </div>
    <div class="card mt-3">
      <div class="card-header card-header-custom"><i class="bi bi-tag me-2"></i> Tasa preferencial (precio mínimo por gramo de oro)</div>
      <div class="card-body">
        <div class="table-responsive tabla-scroll"><table class="table table-sm align-middle mb-0">
          <thead class="table-light sticky-top"><tr><th>Vendedor</th><th class="num" style="width: 220px">Precio mínimo (Q por gramo)</th><th>Última actualización</th></tr></thead>
          <tbody id="tasasBody"></tbody>
        </table></div>
        <div class="form-text">Déjelo vacío para no tener tasa. El vendedor la ve en Inteligencia y al registrar una venta; si vende oro por debajo de ese precio, el sistema le avisa y pide confirmar.</div>
      </div>
    </div>
  </div>`;
let esquemasComision = [], vendedorEsquemas = [];   // vendedorEsquemas: [{ vendedor, esquema_id }]
const esquemasDe = nombre => vendedorEsquemas.filter(x => x.vendedor === nombre).map(x => esquemasComision.find(e => e.id === x.esquema_id)).filter(Boolean);

function construirPestanaComisiones() {
    // Eventos delegados (el panel se arma una vez)
    document.addEventListener('shown.bs.tab', e => { if (e.target.id === 'maestro-tab-comisiones') run(cargarComisiones); });
    document.addEventListener('click', e => {
        if (e.target.closest('#esqNuevo')) nuevoEsquema();
        const b = e.target.closest('[data-esq]');
        if (!b) return;
        const card = b.closest('[data-id]');
        if (b.dataset.esq === 'agregar-tramo') card.querySelector('.esq-tramos').insertAdjacentHTML('beforeend', filaTramo({ desde: '', pct: '' }));
        if (b.dataset.esq === 'quitar-tramo') b.closest('tr').remove();
        if (b.dataset.esq === 'guardar') guardarEsquema(card);
        if (b.dataset.esq === 'eliminar') eliminarEsquema(Number(card.dataset.id));
    });
    document.addEventListener('change', e => {
        const el = e.target.closest('[data-asig]');
        if (el) guardarAsignacion(el);
    });
}

async function cargarComisiones() {
    await cargarMaestros();   // trae también los esquemas y sus asignaciones
    renderEsquemas();
    renderAsignaciones();
}

const filaTramo = t => `<tr><td><div class="input-group input-group-sm"><span class="input-group-text">desde</span>
    <input type="number" class="form-control text-end esq-desde" value="${esc(t.desde)}" min="0" step="1" aria-label="Desde % de cumplimiento"><span class="input-group-text">%</span></div></td>
  <td><div class="input-group input-group-sm"><span class="input-group-text">paga</span>
    <input type="number" class="form-control text-end esq-pct" value="${esc(t.pct)}" min="0" max="100" step="0.01" aria-label="Porcentaje de pago"><span class="input-group-text">%</span></div></td>
  <td class="text-end"><button type="button" class="btn btn-outline-danger btn-sm" data-esq="quitar-tramo" title="Quitar tramo"><i class="bi bi-x-lg"></i></button></td></tr>`;

function renderEsquemas() {
    const usados = id => vendedorEsquemas.filter(x => x.esquema_id === id).length;
    $('esqLista').innerHTML = esquemasComision.map(e => {
        const tramos = [...(e.tramos || [])].sort((a, b) => num(a.desde) - num(b.desde));
        return `<div class="col-lg-6"><div class="border rounded p-3 h-100" data-id="${e.id}">
          <div class="row g-2 mb-2">
            <div class="col-7"><label class="form-label">Nombre</label><input type="text" class="form-control form-control-sm esq-nombre" value="${esc(e.nombre)}"></div>
            <div class="col-5"><label class="form-label">Tipo</label><select class="form-select form-select-sm esq-tipo">
              <option value="INDIVIDUAL" ${e.tipo === 'INDIVIDUAL' ? 'selected' : ''}>Individual</option><option value="GRUPAL" ${e.tipo === 'GRUPAL' ? 'selected' : ''}>Grupal</option></select></div>
          </div>
          <label class="form-label">Tramos por cumplimiento</label>
          <table class="table table-sm mb-1"><tbody class="esq-tramos">${tramos.map(filaTramo).join('')}</tbody></table>
          <button type="button" class="btn btn-link btn-sm p-0 mb-2" data-esq="agregar-tramo"><i class="bi bi-plus"></i> Agregar tramo</button>
          <div class="d-flex align-items-end justify-content-between gap-2 flex-wrap">
            <div style="max-width: 190px"><label class="form-label">Mayoreo</label><div class="input-group input-group-sm"><span class="input-group-text">paga</span>
              <input type="number" class="form-control text-end esq-mayoreo" value="${num(e.pct_mayoreo)}" min="0" max="100" step="0.01" aria-label="Porcentaje de mayoreo"><span class="input-group-text">%</span></div></div>
            <div class="d-flex gap-2 align-items-center"><span class="small text-muted">${usados(e.id)} vendedor(es)</span>
              <button type="button" class="btn btn-outline-danger btn-sm" data-esq="eliminar" title="Eliminar esquema"><i class="bi bi-trash"></i></button>
              <button type="button" class="btn btn-gold btn-sm" data-esq="guardar">Guardar</button></div>
          </div></div></div>`;
    }).join('') || '<div class="col-12 text-muted">No hay esquemas. Cree uno con "Nuevo esquema".</div>';
}

function guardarEsquema(card) {
    const id = Number(card.dataset.id);
    const tramos = [...card.querySelectorAll('.esq-tramos tr')].map(tr => ({ desde: tr.querySelector('.esq-desde').value, pct: tr.querySelector('.esq-pct').value }))
        .filter(t => t.desde !== '' || t.pct !== '').map(t => ({ desde: Math.round(num(t.desde) * 100) / 100, pct: Math.round(num(t.pct) * 100) / 100 }))
        .sort((a, b) => a.desde - b.desde);
    const d = { nombre: normalizarNombre(card.querySelector('.esq-nombre').value), tipo: card.querySelector('.esq-tipo').value,
                pct_mayoreo: Math.round(num(card.querySelector('.esq-mayoreo').value) * 100) / 100, tramos };
    if (!d.nombre) { showAlert('Escriba el nombre del esquema.', 'warning'); return; }
    if (!tramos.length || tramos[0].desde !== 0) { showAlert('El primer tramo debe empezar "desde 0 %".', 'warning'); return; }
    if (new Set(tramos.map(t => t.desde)).size !== tramos.length) { showAlert('Hay dos tramos que empiezan en el mismo %.', 'warning'); return; }
    if (tramos.some(t => t.pct < 0 || t.pct > 100) || d.pct_mayoreo > 100) { showAlert('Los % de pago deben estar entre 0 y 100.', 'warning'); return; }
    run(async () => {
        ok(await sb.from('esquemas_comision').update(d).eq('id', id));
        await cargarComisiones();
        showAlert(`Esquema "${d.nombre}" guardado: ${tramos.map(t => `desde ${t.desde}% → ${t.pct}%`).join(' · ')} · mayoreo ${d.pct_mayoreo}%`, 'success');
    });
}

function nuevoEsquema() {
    const nombre = normalizarNombre(prompt('Nombre del nuevo esquema de comisión:') || '');
    if (!nombre) return;
    run(async () => {
        const orden = Math.max(0, ...esquemasComision.map(e => e.orden || 0)) + 1;
        ok(await sb.from('esquemas_comision').insert({ nombre, tipo: 'INDIVIDUAL', tramos: [{ desde: 0, pct: 1 }], pct_mayoreo: 0, orden }));
        await cargarComisiones();
        showAlert(`Esquema "${nombre}" creado. Configure sus tramos y pulse Guardar.`, 'success');
    });
}

function eliminarEsquema(id) {
    const e = esquemasComision.find(x => x.id === id);
    const n = vendedorEsquemas.filter(x => x.esquema_id === id).length;
    if (!confirm(`¿Eliminar el esquema "${e.nombre}"?${n ? `\n\n${n} vendedor(es) lo tienen asignado y pasarán a su % fijo.` : ''}`)) return;
    run(async () => {
        ok(await sb.from('esquemas_comision').delete().eq('id', id));
        await cargarComisiones();
        showAlert(`Esquema "${e.nombre}" eliminado`, 'success');
    });
}

// ---- Plan de comisión individual: meta sobre lo cobrado y rangos de cumplimiento, programado por mes
let planesComision = [], planModal, planVendedor = null;
const mesActualISO = () => hoyISO().slice(0, 7) + '-01';
const planesDe = nombre => (nombre === NUEVAS ? planNuevas : planesComision.filter(p => p.vendedor === nombre)).sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
const planVigente = (nombre, mes = mesActualISO()) => planesDe(nombre).filter(p => p.tipo !== 'SUPERVISOR' && String(p.desde).slice(0, 10) <= mes).pop() || null;
const planSupVigente = (nombre, mes = mesActualISO()) => planesDe(nombre).filter(p => p.tipo === 'SUPERVISOR' && String(p.desde).slice(0, 10) <= mes).pop() || null;
const porSupervisor = () => $('planTipo').value === 'SUPERVISOR';
// Equipo de un vendedor: usuarios que lo tienen como supervisor (Jerarquías) y vendedores con él como supervisor (Maestros)
const nombreVend = p => (p.vendedor || p.nombre || p.usuario || '').toUpperCase().trim();
function equipoDe(nombre) {
    const k = nombre.toUpperCase().trim();
    const jefes = perfiles.filter(p => nombreVend(p) === k).map(p => p.id);
    return [...new Set([...perfiles.filter(p => jefes.includes(p.supervisor_id)).map(nombreVend),
        ...maestros.vendedores.filter(v => (v.supervisor || '').toUpperCase().trim() === k).map(v => v.nombre.toUpperCase())])].filter(x => x && x !== k).sort();
}
const textoTramos = (tramos, tipo, crit) => (tramos || []).map(t => `${t.nombre ? t.nombre + ' ' : ''}${tipo === 'PRECIO_GRAMO' ? fmtQ(t.desde) + '/g' : tipo === 'SUPERVISOR' ? 'equipo ' + (crit === 'CUMPLIMIENTO' ? fmtPct(t.desde) : fmtQ(t.desde)) : fmtPct(t.desde)}→${t.escala?.length ? t.escala.map(s => `${fmtPct(s.pct)} desde ${fmtQ(s.desde)}`).join('/') : fmtPct(t.pct)}`).join(' · ');
const porPrecio = () => $('planTipo').value === 'PRECIO_GRAMO';

function registrarPlanes() {
    planModal = new bootstrap.Modal($('planModal'));
    document.addEventListener('change', e => { if (e.target.classList?.contains('tasa-input')) guardarTasa(e.target); if (e.target.classList?.contains('meta-input')) guardarMeta(e.target); });
    $('vendedorSelect').addEventListener('change', mostrarTasaVenta);
    $('planCrit').addEventListener('change', () => { const t = tramosForm(); tipoPlanUI(); $('planTramos').innerHTML = (t.length ? t : [{}]).map(filaTramoPlan).join(''); vistaPlan(); });
    $('planBono').addEventListener('input', vistaPlan);
    document.addEventListener('click', e => { const b = e.target.closest('[data-plan]'); if (b) abrirPlan(b.dataset.plan); });
    $('planAgregarTramo').addEventListener('click', () => { $('planTramos').insertAdjacentHTML('beforeend', filaTramoPlan({})); vistaPlan(); });
    $('planTramos').addEventListener('click', e => {
        const tr = e.target.closest('tr');
        if (e.target.closest('.plan-quitar')) { if (tr.nextElementSibling?.classList.contains('plan-escala')) tr.nextElementSibling.remove(); tr.remove(); }
        if (e.target.closest('.plan-esc-toggle')) {
            const esc = tr.nextElementSibling; esc.classList.toggle('d-none');
            if (!esc.classList.contains('d-none') && !esc.querySelector('.plan-esc')) esc.querySelector('.plan-esc-lista').innerHTML = filaEscala({ desde: 0, pct: tr.querySelector('.plan-pct').value }) + filaEscala({});
        }
        if (e.target.closest('.plan-esc-add')) e.target.closest('td').querySelector('.plan-esc-lista').insertAdjacentHTML('beforeend', filaEscala({}));
        if (e.target.closest('.plan-esc-quitar')) e.target.closest('.plan-esc').remove();
        vistaPlan();
    });
    $('planTramos').addEventListener('input', vistaPlan);
    $('planMeta').addEventListener('input', vistaPlan);
    // Al cambiar de tipo se cargan los rangos de ese tipo (o en blanco), conservando el mes elegido
    $('planTipo').addEventListener('change', () => { const mes = $('planDesde').value; cargarPlanEnForm(null); if (mes) $('planDesde').value = mes; });
    $('planGuardar').addEventListener('click', guardarPlan);
    $('planProgramados').addEventListener('click', e => {
        const ed = e.target.closest('.plan-editar'), del = e.target.closest('.plan-eliminar');
        if (ed) cargarPlanEnForm(planesComision.find(p => p.id === Number(ed.dataset.id)));
        if (del) eliminarPlan(Number(del.dataset.id));
    });
}

// Cumplimiento: rangos en % de la meta. Precio por gramo: rangos en Q por gramo
function tipoPlanUI() {
    const pg = porPrecio(), sup = porSupervisor(), supCum = sup && $('planCrit').value === 'CUMPLIMIENTO';
    $('planMetaBox').classList.toggle('d-none', pg || (sup && !supCum));
    $('planCritBox').classList.toggle('d-none', !sup);
    $('planBonoBox').classList.toggle('d-none', !sup);
    $('planMetaLabel').textContent = supCum ? 'Meta general del equipo (Q) · 0 = suma de sus metas' : 'Meta mensual cobrada (Q)';
    $('planColDesde').textContent = pg ? 'Ventas con precio por gramo desde' : supCum ? 'Si el equipo cumplió desde (% de la meta general)' : sup ? 'Si su equipo cobró en el mes desde' : 'Si cumplió desde (% de la meta)';
    $('planColNombre').classList.toggle('d-none', !pg);
    $('planColEquiv').classList.toggle('d-none', pg || sup);
}

const supMonto = () => porSupervisor() && $('planCrit').value !== 'CUMPLIMIENTO';
const filaEscala = e => `<span class="plan-esc d-inline-flex align-items-center gap-1 me-2">desde Q <input type="number" class="form-control form-control-sm text-end plan-esc-desde" style="width: 115px" min="0" step="0.01" value="${e.desde ?? ''}" aria-label="Desde monto vendido en el renglón">
    → <input type="number" class="form-control form-control-sm text-end plan-esc-pct" style="width: 70px" min="0" max="100" step="0.01" value="${e.pct ?? ''}" aria-label="% de comisión"> %
    <button type="button" class="btn btn-link btn-sm text-danger p-0 plan-esc-quitar" title="Quitar" aria-label="Quitar tramo de la escala"><i class="bi bi-x"></i></button></span>`;
const filaTramoPlan = t => `<tr class="plan-fila">
    <td class="${porPrecio() ? '' : 'd-none'}"><input type="text" class="form-control form-control-sm plan-nombre" value="${esc(t.nombre || '')}" placeholder="Ej. Mayoreo" aria-label="Nombre del renglón" style="min-width: 110px"></td>
    <td><div class="input-group input-group-sm">${porPrecio() || supMonto() ? '<span class="input-group-text">Q</span>' : ''}<input type="number" class="form-control text-end plan-desde" min="0" step="0.01" value="${t.desde ?? ''}" aria-label="${porPrecio() ? 'Desde precio por gramo' : supMonto() ? 'Desde monto cobrado por el equipo' : 'Desde % de cumplimiento'}">${supMonto() ? '' : `<span class="input-group-text">${porPrecio() ? '/ g' : '%'}</span>`}</div></td>
    <td><div class="input-group input-group-sm"><input type="number" class="form-control text-end plan-pct" min="0" max="100" step="0.01" value="${t.pct ?? ''}" aria-label="% de comisión"><span class="input-group-text">%</span></div></td>
    <td class="small text-muted plan-equiv ${porPrecio() || porSupervisor() ? 'd-none' : ''}"></td>
    <td class="text-end text-nowrap">${porPrecio() ? `<button type="button" class="btn btn-outline-secondary btn-sm plan-esc-toggle" title="Escala por lo vendido en este renglón" aria-label="Escala del renglón"><i class="bi bi-bar-chart-steps"></i></button> ` : ''}<button type="button" class="btn btn-outline-danger btn-sm plan-quitar" title="Quitar rango" aria-label="Quitar rango"><i class="bi bi-x-lg"></i></button></td></tr>`
    + (porPrecio() ? `<tr class="plan-escala ${t.escala?.length ? '' : 'd-none'}"><td colspan="5" class="pt-0">
        <div class="d-flex flex-wrap align-items-center gap-1 ps-2 small border-start border-3 border-warning">
          <span class="text-muted me-1">Escala por lo vendido en este renglón en el mes:</span><span class="plan-esc-lista">${(t.escala || []).map(filaEscala).join('')}</span>
          <button type="button" class="btn btn-link btn-sm plan-esc-add p-0">+ tramo</button></div></td></tr>` : '');

function tramosForm() {
    return [...$('planTramos').querySelectorAll('tr.plan-fila')].map(tr => {
        const escRow = tr.nextElementSibling?.classList.contains('plan-escala') && !tr.nextElementSibling.classList.contains('d-none') ? tr.nextElementSibling : null;
        const escala = escRow ? [...escRow.querySelectorAll('.plan-esc')].map(s => ({ desde: s.querySelector('.plan-esc-desde').value, pct: s.querySelector('.plan-esc-pct').value }))
            .filter(s => s.desde !== '' && s.pct !== '').map(s => ({ desde: num(s.desde), pct: num(s.pct) })).sort((a, b) => a.desde - b.desde) : [];
        return { desde: tr.querySelector('.plan-desde').value, pct: tr.querySelector('.plan-pct').value, nombre: tr.querySelector('.plan-nombre')?.value.trim() || '', escala };
    }).filter(t => t.desde !== '' || t.pct !== '').map(t => ({ desde: num(t.desde), pct: num(t.pct), ...(porPrecio() && t.nombre ? { nombre: t.nombre.toUpperCase() } : {}),
        ...(porPrecio() && t.escala.length ? { escala: t.escala } : {}) }));
}

function vistaPlan() {
    const meta = num($('planMeta').value);
    $('planTramos').querySelectorAll('tr.plan-fila').forEach(tr => {
        const d = tr.querySelector('.plan-desde').value;
        tr.querySelector('.plan-equiv').textContent = d !== '' && meta > 0 ? fmtQ(meta * num(d) / 100) : '';
    });
    const t = tramosForm().sort((a, b) => a.desde - b.desde);
    if (porSupervisor()) {
        const eq = equipoDe(planVendedor);
        const equipoTxt = eq.length ? `<div class="mt-1"><b>Su equipo (${eq.length}):</b> ${eq.map(esc).join(', ')}</div>`
            : '<div class="mt-1 text-warning">No tiene equipo asignado: asígnelo en <b>Jerarquías</b> (o el supervisor en Maestros → Comisiones).</div>';
        if (!t.length) { $('planVista').innerHTML = '<span class="text-muted">Agregue los rangos: con uno solo desde Q 0 es un % fijo del equipo (ej. desde Q 0 gana 1 %); o por montos (desde Q 0 gana 0.5 %, desde Q 100,000 gana 1 %...).</span>' + equipoTxt; return; }
        const bono = num($('planBono').value), bonoTxt = bono > 0 ? `<div class="mt-1">Además, <b>bono de ${fmtQ(bono)}</b> si TODAS las personas de su equipo (con meta) llegan al 100 % de su meta del mes.</div>` : '';
        if ($('planCrit').value === 'CUMPLIMIENTO') {
            const meta = num($('planMeta').value);
            const filas = t.map((x, i) => `<li>Si el equipo cumplió <b>desde ${fmtPct(x.desde)}</b>${t[i + 1] ? ` y menos de ${fmtPct(t[i + 1].desde)}` : ' o más'} de la meta general → gana <b>${fmtPct(x.pct)}</b> de todo lo cobrado por el equipo</li>`).join('');
            $('planVista').innerHTML = `<div class="fw-semibold">Así queda:</div><ul class="mb-0">${filas}</ul>`
                + `<div class="mt-1">Meta general: ${meta > 0 ? `<b>${fmtQ(meta)}</b>` : 'la suma de las metas de su equipo'}. Se suma a su comisión propia.</div>` + bonoTxt + equipoTxt;
            return;
        }
        const filas = t.map((x, i) => `<li>Si su equipo cobró <b>desde ${fmtQ(x.desde)}</b>${t[i + 1] ? ` y menos de ${fmtQ(t[i + 1].desde)}` : ' o más'} → gana <b>${fmtPct(x.pct)}</b> de todo lo cobrado por el equipo</li>`).join('');
        const ej = t[t.length - 1].desde > 0 ? t[t.length - 1].desde : 100000, tr = [...t].reverse().find(x => x.desde <= ej);
        $('planVista').innerHTML = `<div class="fw-semibold">Así queda:</div><ul class="mb-0">${filas}</ul>`
            + `<div class="mt-1">Se suma a su comisión propia. Ejemplo: si su equipo cobra ${fmtQ(ej)} en el mes, gana ${fmtPct(tr?.pct || 0)} = <b>${fmtQ(ej * (tr?.pct || 0) / 100)}</b>.</div>` + bonoTxt + equipoTxt;
        return;
    }
    if (porPrecio()) {
        if (!t.length) { $('planVista').innerHTML = '<span class="text-muted">Agregue los renglones (por ejemplo: Mayoreo desde Q 750/g gana 1.5 %, Especial desde Q 900/g gana 2.5 %, Detalle desde Q 1,000/g gana 3.5 %).</span>'; return; }
        const filas = t.map((x, i) => `<li>${x.nombre ? `<b>${esc(x.nombre)}</b>: ` : ''}ventas a <b>${fmtQ(x.desde)}/g</b>${t[i + 1] ? ` y menos de ${fmtQ(t[i + 1].desde)}/g` : ' o más'} → lo cobrado de esas ventas gana `
            + (x.escala?.length ? x.escala.map((s, j) => `<b>${fmtPct(s.pct)}</b> ${x.escala[j + 1] ? `si en el renglón se vende de ${fmtQ(s.desde)} a ${fmtQ(x.escala[j + 1].desde - 0.01)}` : `si se vende ${fmtQ(s.desde)} o más`}`).join('; ') : `<b>${fmtPct(x.pct)}</b>`) + '</li>').join('');
        $('planVista').innerHTML = `<div class="fw-semibold">Así queda:</div><ul class="mb-0">${filas}</ul>`
            + `<div class="mt-1">Cada venta se clasifica por <b>su propio</b> precio por gramo (valor del oro ÷ gramos). Lo que se cobra de esa venta en el mes paga el % de su renglón, y la comisión es la suma de los renglones.</div>`
            + (t[0].desde > 0 ? `<div class="text-warning">Lo cobrado de ventas a menos de ${fmtQ(t[0].desde)}/g (o sin oro) no paga comisión.</div>` : '');
        return;
    }
    if (!t.length) { $('planVista').innerHTML = '<span class="text-muted">Agregue los rangos (por ejemplo: desde 0 % gana 1 %, desde 80 % gana 2 %, desde 100 % gana 3 %).</span>'; return; }
    const filas = t.map((x, i) => {
        const hasta = t[i + 1] ? `menos de ${fmtPct(t[i + 1].desde)}` : 'en adelante';
        return `<li>Cumplimiento <b>desde ${fmtPct(x.desde)}</b> ${t[i + 1] ? `y ${hasta}` : hasta}${meta > 0 ? ` (cobrar ${fmtQ(meta * x.desde / 100)}${t[i + 1] ? ` a ${fmtQ(meta * t[i + 1].desde / 100)}` : ' o más'})` : ''} → gana <b>${fmtPct(x.pct)}</b> de lo cobrado</li>`;
    }).join('');
    const ej = meta > 0 ? (() => { const c = meta * 0.9, cu = 90, tr = [...t].reverse().find(x => x.desde <= cu); return `<div class="mt-1">Ejemplo: si cobra ${fmtQ(c)} (90 % de la meta) gana ${tr ? `${fmtPct(tr.pct)} = <b>${fmtQ(c * tr.pct / 100)}</b>` : '<b>Q 0.00</b> (no alcanza el primer rango)'}.</div>`; })() : '';
    $('planVista').innerHTML = `<div class="fw-semibold">Así queda:</div><ul class="mb-0">${filas}</ul>${t[0].desde > 0 ? `<div class="text-warning">Con menos de ${fmtPct(t[0].desde)} de cumplimiento no gana comisión.</div>` : ''}${ej}`;
}

function cargarPlanEnForm(p) {
    $('planFormTitulo').textContent = p ? `Editar plan vigente desde ${nombreMes(String(p.desde).slice(0, 10))}` : 'Programar plan';
    $('planTipo').value = p?.tipo || $('planTipo').value || planVigente(planVendedor)?.tipo || 'CUMPLIMIENTO';
    const refSup = planSupVigente(planVendedor);
    $('planCrit').value = (p?.tipo === 'SUPERVISOR' ? p.criterio_sup : refSup?.criterio_sup) || 'MONTO';
    $('planBono').value = (p?.tipo === 'SUPERVISOR' ? num(p.bono) : num(refSup?.bono)) || '';
    tipoPlanUI();
    $('planDesde').value = p ? String(p.desde).slice(0, 7) : hoyISO().slice(0, 7);
    $('planMeta').value = p ? num(p.meta) || '' : $('planTipo').value === 'SUPERVISOR' ? (num(refSup?.meta) || '')
        : (planVigente(planVendedor)?.meta ?? (maestros.vendedores.find(v => v.nombre === planVendedor)?.meta_mensual || ''));
    const ref = $('planTipo').value === 'SUPERVISOR' ? planSupVigente(planVendedor) : planVigente(planVendedor);
    const base = p?.tramos?.length ? p.tramos : ref?.tramos?.length && ref.tipo === $('planTipo').value ? ref.tramos : [{ desde: 0, pct: '' }];
    $('planTramos').innerHTML = base.map(filaTramoPlan).join('');
    vistaPlan();
}

function renderPlanesProgramados() {
    const lista = planesDe(planVendedor), vig = planVigente(planVendedor);
    $('planProgramados').innerHTML = lista.length ? `<div class="fw-semibold mb-1">Planes programados</div>
        <div class="table-responsive"><table class="table table-sm align-middle mb-0"><thead class="table-light"><tr><th>Vigente desde</th><th>Tipo</th><th class="num">Meta cobrada</th><th>Rangos → comisión</th><th></th></tr></thead><tbody>
        ${lista.map(p => { const v = p === vig || p === planSupVigente(planVendedor); return `<tr${v ? ' class="table-warning"' : ''}><td>${nombreMes(String(p.desde).slice(0, 10))}${v ? ' <span class="badge text-bg-warning">vigente</span>' : String(p.desde).slice(0, 10) > mesActualISO() ? ' <span class="badge text-bg-info">programado</span>' : ''}</td>
            <td class="small">${p.tipo === 'PRECIO_GRAMO' ? 'Precio del gramo' : p.tipo === 'SUPERVISOR' ? 'Supervisor (equipo)' : 'Cumplimiento'}</td>
            <td class="num">${p.tipo === 'CUMPLIMIENTO' || (p.tipo === 'SUPERVISOR' && p.criterio_sup === 'CUMPLIMIENTO') ? (num(p.meta) ? fmtQ(p.meta) : 'suma del equipo') : '—'}</td>
            <td class="small">${esc(textoTramos(p.tramos, p.tipo, p.criterio_sup))}${num(p.bono) ? ` · bono ${fmtQ(p.bono)} con todo el equipo al 100 %` : ''}</td>
            <td class="text-end text-nowrap"><button type="button" class="btn btn-outline-secondary btn-sm plan-editar" data-id="${p.id}" title="Editar" aria-label="Editar plan"><i class="bi bi-pencil"></i></button>
              <button type="button" class="btn btn-outline-danger btn-sm plan-eliminar" data-id="${p.id}" title="Eliminar" aria-label="Eliminar plan"><i class="bi bi-trash"></i></button></td></tr>`; }).join('')}
        </tbody></table></div>` : '<div class="alert alert-light border small py-2">Todavía no tiene plan individual: se le paga con sus esquemas o su % fijo.</div>';
}

function abrirPlan(nombre) {
    if (!esAdmin()) return;
    if (!perfiles.length) { run(async () => { await cargarPerfiles(); abrirPlan(nombre); }); return; }
    planVendedor = nombre;
    $('planTipo').querySelector('option[value="SUPERVISOR"]').hidden = nombre === NUEVAS;
    $('planTipo').value = planVigente(nombre)?.tipo || 'CUMPLIMIENTO';
    $('planTitulo').textContent = nombre === NUEVAS ? 'Plan de asesoras nuevas (0 a 6 meses)' : `Plan de comisión · ${nombre}`;
    renderPlanesProgramados();
    cargarPlanEnForm(null);
    planModal.show();
}

function guardarPlan() {
    const mes = $('planDesde').value, tipo = $('planTipo').value, crit = $('planCrit').value, tramos = tramosForm();
    const meta = tipo === 'CUMPLIMIENTO' || (tipo === 'SUPERVISOR' && crit === 'CUMPLIMIENTO') ? num($('planMeta').value) : 0, bono = tipo === 'SUPERVISOR' ? num($('planBono').value) : 0;
    if (!mes) { showAlert('Indique desde qué mes aplica el plan.', 'warning'); $('planDesde').focus(); return; }
    if (tipo === 'CUMPLIMIENTO' && !(meta > 0)) { showAlert('Escriba la meta mensual (sobre lo cobrado).', 'warning'); $('planMeta').focus(); return; }
    if (!tramos.length) { showAlert('Agregue al menos un rango.', 'warning'); return; }
    if (tramos.some(t => t.pct < 0 || t.pct > 100 || t.desde < 0)) { showAlert(`Revise los rangos: ${tipo === 'PRECIO_GRAMO' ? 'el precio' : 'el cumplimiento'} no puede ser negativo y la comisión va de 0 a 100 %.`, 'warning'); return; }
    const existe = planesDe(planVendedor).find(p => String(p.desde).slice(0, 7) === mes && (p.tipo === 'SUPERVISOR') === (tipo === 'SUPERVISOR'));
    if (existe && !confirm(`Ya hay un plan desde ${nombreMes(mes + '-01')}. ¿Reemplazarlo?`)) return;
    run(async () => {
        if (planVendedor === NUEVAS) {
            ok(await sb.rpc('guardar_plan_nuevas', { p_desde: mes + '-01', p_meta: meta, p_tramos: tramos, p_tipo: tipo }));
            planNuevas = ok(await sb.from('plan_nuevas').select('*').order('desde')).map(p => ({ ...p, vendedor: NUEVAS }));
        } else {
            ok(await sb.rpc('guardar_plan_comision', { p_vendedor: planVendedor, p_desde: mes + '-01', p_meta: meta, p_tramos: tramos, p_tipo: tipo, p_bono: bono, p_criterio: tipo === 'SUPERVISOR' ? crit : null }));
            planesComision = ok(await sb.from('planes_comision').select('*').order('desde'));
        }
        renderPlanesProgramados(); cargarPlanEnForm(null);
        if ($('asigComisiones')) renderAsignaciones();
        renderMaestro('vendedores');
        showAlert(`Plan de ${planVendedor === NUEVAS ? 'asesoras nuevas' : planVendedor} guardado: desde ${nombreMes(mes + '-01')}, ${tipo === 'PRECIO_GRAMO' ? 'por precio del gramo (venta por venta)' : tipo === 'SUPERVISOR' ? 'comisión de supervisor sobre lo cobrado por su equipo' : `meta ${fmtQ(meta)} cobrada`}, ${tramos.length} rango(s).`, 'success');
    });
}

function eliminarPlan(id) {
    const p = planesComision.find(x => x.id === id);
    if (!p || !confirm(`¿Eliminar el plan vigente desde ${nombreMes(String(p.desde).slice(0, 10))}?\n\nLos meses que usaban este plan se recalculan con el plan anterior (o con sus esquemas / % fijo si no hay otro).`)) return;
    run(async () => {
        if (planVendedor === NUEVAS) { ok(await sb.rpc('eliminar_plan_nuevas', { p_id: id })); planNuevas = planNuevas.filter(x => x.id !== id); }
        else { ok(await sb.rpc('eliminar_plan_comision', { p_id: id })); planesComision = planesComision.filter(x => x.id !== id); }
        renderPlanesProgramados(); cargarPlanEnForm(null);
        if ($('asigComisiones')) renderAsignaciones();
        renderMaestro('vendedores');
        showAlert('Plan eliminado', 'success');
    });
}

function renderAsignaciones() {
    const vendedores = maestros.vendedores.filter(v => v.activo !== false);
    $('asigComisiones').innerHTML = vendedores.map(v => {
        const datos = `data-nombre="${esc(v.nombre)}"`;
        const suyos = esquemasDe(v.nombre).map(e => e.id);
        const tieneGrupal = esquemasDe(v.nombre).some(e => e.tipo === 'GRUPAL');
        const plan = planVigente(v.nombre), prox = planesDe(v.nombre).find(p => String(p.desde).slice(0, 10) > mesActualISO());
        return `<tr><td class="fw-semibold">${esc(v.nombre)}</td>
          <td><input type="date" class="form-control form-control-sm" data-asig="fecha_ingreso" ${datos} value="${v.fecha_ingreso ? String(v.fecha_ingreso).slice(0, 10) : ''}" aria-label="Fecha de ingreso">
            <div class="small mt-1">${badgeNueva(v)}${esNueva(v) ? ` <span class="text-muted">hasta ${fmtFecha(finNueva(v))}</span>` : ''}</div></td>
          <td class="text-center"><input class="form-check-input" type="checkbox" data-asig="ver_rangos" ${datos} ${v.ver_rangos ? 'checked' : ''} aria-label="Ve los rangos de negociación"></td>
          <td style="min-width: 170px">${plan ? `<div class="small"><b>${plan.tipo === 'PRECIO_GRAMO' ? 'Por precio del gramo' : `Meta ${fmtQ(plan.meta)} cobrada`}</b></div><div class="small text-muted">${esc(textoTramos(plan.tramos, plan.tipo))}</div>` : '<span class="small text-muted">Sin plan</span>'}
            ${planSupVigente(v.nombre) ? `<div class="small mt-1"><b>Supervisor:</b> <span class="text-muted">${esc(textoTramos(planSupVigente(v.nombre).tramos, 'SUPERVISOR', planSupVigente(v.nombre).criterio_sup))}${num(planSupVigente(v.nombre).bono) ? ` · bono ${fmtQ(planSupVigente(v.nombre).bono)}` : ''}</span></div>` : ''}
            ${prox ? `<div class="small text-info">Programado desde ${nombreMes(String(prox.desde).slice(0, 10))}</div>` : ''}
            <button type="button" class="btn btn-gold btn-sm mt-1" data-plan="${esc(v.nombre)}"><i class="bi bi-sliders me-1"></i>${plan || prox || planSupVigente(v.nombre) ? 'Ver / cambiar' : 'Configurar'}</button></td>
          <td>${esquemasComision.map(e => `<div class="form-check form-check-inline m-0 me-2">
              <input class="form-check-input" type="checkbox" id="asig-${esc(v.nombre)}-${e.id}" data-asig="esquema" data-esquema="${e.id}" ${datos} ${suyos.includes(e.id) ? 'checked' : ''}>
              <label class="form-check-label small" for="asig-${esc(v.nombre)}-${e.id}">${esc(e.nombre)}${e.tipo === 'GRUPAL' ? ' <span class="text-muted">(grupal)</span>' : ''}</label></div>`).join('')
              || '<span class="text-muted small">Cree un esquema arriba</span>'}</td>
          <td><select class="form-select form-select-sm" data-asig="supervisor" ${datos} aria-label="Supervisor">
            <option value="">(ninguno)</option>${vendedores.filter(x => x.nombre !== v.nombre).map(x => `<option value="${esc(x.nombre)}" ${v.supervisor === x.nombre ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></td>
          <td><input type="number" class="form-control form-control-sm text-end" style="min-width: 105px" data-asig="meta_mensual" ${datos} value="${num(v.meta_mensual)}" min="0" step="0.01" ${plan ? 'disabled title="Usa la meta de su plan individual"' : ''} aria-label="Meta individual"></td>
          <td><input type="number" class="form-control form-control-sm text-end" style="min-width: 105px" data-asig="meta_grupal" ${datos} value="${num(v.meta_grupal)}" min="0" step="0.01"
              ${tieneGrupal ? '' : 'disabled title="Solo aplica con un esquema grupal"'} aria-label="Meta grupal"></td>
          <td><input type="number" class="form-control form-control-sm text-end" style="min-width: 75px" data-asig="comision_pct" ${datos} value="${num(v.comision_pct)}" min="0" max="100" step="0.01"
              ${suyos.length || plan ? `disabled title="${plan ? 'Tiene plan individual' : 'Tiene esquemas asignados'}"` : ''} aria-label="Porcentaje fijo"></td></tr>`;
    }).join('') || '<tr><td colspan="9" class="text-muted">No hay vendedores activos.</td></tr>';
    renderTasas();
    renderNuevasResumen();
}

function guardarAsignacion(el) {
    const campo = el.dataset.asig, nombre = el.dataset.nombre;
    if (campo === 'esquema') {
        const id = Number(el.dataset.esquema), e = esquemasComision.find(x => x.id === id);
        run(async () => {
            if (el.checked) ok(await sb.from('vendedor_esquemas').insert({ vendedor: nombre, esquema_id: id }));
            else ok(await sb.from('vendedor_esquemas').delete().eq('vendedor', nombre).eq('esquema_id', id));
            vendedorEsquemas = el.checked ? [...vendedorEsquemas, { vendedor: nombre, esquema_id: id }]
                : vendedorEsquemas.filter(x => !(x.vendedor === nombre && x.esquema_id === id));
            renderAsignaciones(); renderEsquemas(); renderMaestro('vendedores');
            const lista = esquemasDe(nombre).map(x => x.nombre);
            showAlert(`${nombre}: ${el.checked ? 'se agregó' : 'se quitó'} el esquema ${e?.nombre}. Esquemas: ${lista.length ? lista.join(' + ') : 'ninguno (% fijo)'}`, 'success');
        });
        return;
    }
    if (campo === 'fecha_ingreso' || campo === 'ver_rangos') {
        const valor = campo === 'ver_rangos' ? el.checked : (el.value || null);
        run(async () => {
            ok(await sb.from('vendedores').update({ [campo]: valor }).eq('nombre', nombre));
            const v = maestros.vendedores.find(x => x.nombre === nombre);
            if (v) v[campo] = valor;
            renderAsignaciones(); renderMaestro('vendedores');
            showAlert(campo === 'ver_rangos' ? `${nombre}: ${valor ? 've' : 'ya no ve'} los rangos de negociación`
                : `${nombre}: ingreso ${valor ? fmtFecha(valor) : 'sin fecha'}${esNueva(v) ? ` · asesora nueva hasta ${fmtFecha(finNueva(v))}` : ''}`, 'success');
        });
        return;
    }
    let valor = el.value;
    if (campo === 'supervisor') valor = valor || null;
    else {
        valor = Math.round(num(valor) * 100) / 100;
        if (valor < 0 || (campo === 'comision_pct' && valor > 100)) { el.reportValidity(); return; }
    }
    run(async () => {
        ok(await sb.from('vendedores').update({ [campo]: valor }).eq('nombre', nombre));
        const v = maestros.vendedores.find(x => x.nombre === nombre);
        if (v) v[campo] = valor;
        renderMaestro('vendedores');
        const txt = { supervisor: `supervisor(a) ${valor || 'ninguno'}`, meta_mensual: `meta individual ${fmtQ(valor)}`,
                      meta_grupal: `meta grupal ${fmtQ(valor)}`, comision_pct: `comisión fija ${fmtPct(valor)}` }[campo];
        showAlert(`${nombre}: ${txt}`, 'success');
    });
}

// ---------------------------------------------------------------- cuadre de tiendas (cierre mensual)
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = iso => { const [y, m] = iso.split('-').map(Number); return `${MESES_LARGOS[m - 1]} ${y}`; };
const mesAnterior = iso => { const [y, m] = iso.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 10); };
const fmtPct = v => `${num(v).toLocaleString('es-GT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

// bueno: si subir es bueno ('sube'), malo ('baja') o ninguno (null)
const INDICADORES_CUADRE = [
    { id: 'cartera', titulo: 'Cuentas por cobrar al cierre', icono: 'cash-stack', campo: 'cartera', fmt: v => fmtQ(v), dims: ['tienda'], bueno: 'baja' },
    { id: 'recaudo', titulo: 'Recaudo del mes', icono: 'cash-coin', campo: 'recaudo', recaudo: true, fmt: v => fmtQ(v), dims: ['tienda', 'metodo'], bueno: 'sube' },
    { id: 'inventario', titulo: 'Inventario disponible al cierre', icono: 'boxes', campo: 'inventario_gr', fmt: v => fmtG(v), dims: ['tienda'], bueno: null },
    { id: 'ventas_gr', titulo: 'Ventas en gramos', icono: 'gem', campo: 'ventas_gr', fmt: v => fmtG(v), dims: ['tienda', 'vendedor'], bueno: 'sube' },
    { id: 'ventas_q', titulo: 'Ventas en dinero', icono: 'currency-dollar', campo: 'ventas_q', fmt: v => fmtQ(v), dims: ['tienda', 'vendedor'], bueno: 'sube' },
    { id: 'comision', titulo: 'Comisiones', icono: 'percent', campo: 'comision', fmt: v => fmtQ(v), dims: ['vendedor'], totalDim: 'vendedor', bueno: null },
    { id: 'meta', titulo: 'Cumplimiento de meta', icono: 'bullseye', meta: true, dims: ['vendedor'], bueno: 'sube' },
    { id: 'caja', titulo: 'Caja menor al cierre', icono: 'safe2', campo: 'caja', caja: true, fmt: v => fmtQ(v), dims: ['tienda', 'usuario'], bueno: null },
];
let cuadreFilas = [];

function registrarCuadre() {
    const hoy = hoyISO().slice(0, 7);
    const [y, m] = hoy.split('-').map(Number);
    $('cuaHasta').value = hoy;
    $('cuaDesde').value = new Date(Date.UTC(y, m - 6, 1)).toISOString().slice(0, 7);
    $('cuadre-tab').addEventListener('shown.bs.tab', () => { if (!$('cuaMeses').children.length) cargarCuadre(); });
    ['cuaTienda', 'cuaDesde', 'cuaHasta'].forEach(id => $(id).addEventListener('change', cargarCuadre));
    $('cuaActualizar').addEventListener('click', cargarCuadre);
    $('cuaExportar').addEventListener('click', exportarCuadre);
}

function cargarCuadre() {
    const desde = $('cuaDesde').value, hasta = $('cuaHasta').value;
    if (!desde || !hasta) return;
    if (desde > hasta) { showAlert('El mes "Desde" es posterior a "Hasta".', 'warning'); return; }
    run(async () => {
        // Se pide un mes antes para calcular la variación del primero
        cuadreFilas = ok(await sb.rpc('cuadre_tiendas', {
            p_desde: mesAnterior(desde + '-01'), p_hasta: hasta + '-01', p_tienda: $('cuaTienda').value || null,
        })).map(r => ({ ...r, mes: String(r.mes).slice(0, 10) }));
        renderCuadre();
    });
}

// Valor de un indicador para un mes (total o de una clave de tienda/vendedor)
function valorCuadre(ind, mes, dim = null, clave = null) {
    const filas = cuadreFilas.filter(r => r.mes === mes && (ind.meta ? r.dimension === 'vendedor' : r.dimension === (dim || ind.totalDim || 'tienda'))
        && (clave === null || r.clave === clave));
    if (ind.meta) {
        const conMeta = filas.filter(r => num(r.meta) > 0);
        const metaTotal = conMeta.reduce((t, r) => t + num(r.meta), 0);
        const ventas = conMeta.reduce((t, r) => t + num(r.recaudo), 0);   // lo cobrado (base de la comisión)
        return metaTotal > 0 ? { valor: ventas / metaTotal * 100, ventas, meta: metaTotal } : null;
    }
    const suma = c => filas.reduce((t, r) => t + num(r[c]), 0);
    if (ind.recaudo) return { valor: suma('recaudo'), efectivo: suma('recaudo_efectivo') };
    if (ind.id === 'comision' && clave !== null && filas[0])
        return { valor: suma('comision'),
                 detalle: cuadreFilas.filter(r => r.mes === mes && r.dimension === 'comision' && r.clave === clave) };
    return ind.caja ? { valor: suma('caja'), entradas: suma('caja_entradas'), salidas: suma('caja_salidas') } : { valor: suma(ind.campo) };
}

function variacionCuadre(ind, actual, previo) {
    if (!actual || !previo) return '<span class="variacion neutra">—</span>';
    let dif, txt;
    if (ind.meta) { dif = actual.valor - previo.valor; txt = `${dif >= 0 ? '+' : ''}${dif.toFixed(1)} pts`; }
    else {
        if (Math.abs(previo.valor) < 0.005) return `<span class="variacion neutra">${Math.abs(actual.valor) < 0.005 ? '0 %' : 'nuevo'}</span>`;
        dif = (actual.valor - previo.valor) / Math.abs(previo.valor) * 100;
        txt = `${dif >= 0 ? '+' : ''}${dif.toLocaleString('es-GT', { maximumFractionDigits: 1 })} %`;
    }
    const flecha = Math.abs(dif) < 0.05 ? '' : dif > 0 ? '▲ ' : '▼ ';
    const clase = !ind.bueno || Math.abs(dif) < 0.05 ? 'neutra' : (dif > 0) === (ind.bueno === 'sube') ? 'buena' : 'mala';
    return `<span class="variacion ${clase}">${flecha}${txt}</span>`;
}

const textoValorCuadre = (ind, v) => !v ? '—' : ind.meta ? fmtPct(v.valor) : ind.fmt(v.valor);

function renderCuadre() {
    const desde = $('cuaDesde').value + '-01', hasta = $('cuaHasta').value + '-01', mesHoy = hoyISO().slice(0, 7) + '-01';
    const meses = [...new Set(cuadreFilas.map(r => r.mes))].filter(m => m >= desde && m <= hasta).sort().reverse();
    $('cuaMeses').innerHTML = meses.map(mes => {
        const prev = mesAnterior(mes);
        const tarjetas = INDICADORES_CUADRE.map(ind => {
            const actual = valorCuadre(ind, mes), previo = valorCuadre(ind, prev);
            const sub = ind.meta
                ? (actual ? `Ventas ${fmtQ(actual.ventas)} de una meta de ${fmtQ(actual.meta)}` : 'Configure las metas en Maestros &gt; Vendedores')
                : ind.caja ? `Entradas del mes ${fmtQ(actual?.entradas)} · Salidas ${fmtQ(actual?.salidas)}`
                : ind.recaudo ? `Abonos a cartera ${fmtQ(num(actual?.valor) - num(actual?.efectivo))} · Ventas en efectivo ${fmtQ(actual?.efectivo)}`
                : `${nombreMes(prev)}: ${previo ? ind.fmt(previo.valor) : '—'}`;
            const detalle = ind.dims.map(dim => {
                const claves = [...new Set(cuadreFilas.filter(r => r.mes === mes && r.dimension === dim && (!ind.meta || num(r.meta) > 0)).map(r => r.clave))];
                const filas = claves.map(k => ({ k, a: valorCuadre(ind, mes, dim, k), p: valorCuadre(ind, prev, dim, k) }))
                    .filter(x => x.a && (ind.meta || Math.abs(x.a.valor) > 0.005 || (x.p && Math.abs(x.p.valor) > 0.005)))
                    .sort((x, y) => num(y.a.valor) - num(x.a.valor));
                if (!filas.length) return '';
                return `<details class="cuadre-detalle"><summary>Por ${dim === 'tienda' ? 'tienda / bodega' : dim === 'usuario' ? 'usuario' : dim === 'metodo' ? 'método de pago' : 'vendedor'} (${filas.length})</summary>
                    <table class="table table-sm mb-0"><tbody>${filas.map(x => `<tr><td>${esc(x.k)}${ind.meta ? `<div class="small text-muted">${fmtQ(x.a.ventas)} de ${fmtQ(x.a.meta)}</div>`
                        : ind.caja && (x.a.entradas || x.a.salidas) ? `<div class="small text-muted">+${fmtQ(x.a.entradas)} / −${fmtQ(x.a.salidas)}</div>`
                        : ind.id === 'comision' && x.a.detalle?.length ? x.a.detalle.map(d => `<div class="small text-muted">${esc(d.esquema)} · ${d.cumplimiento != null ? `cumplimiento ${fmtPct(d.cumplimiento)} · ` : ''}tramo ${fmtPct(d.comision_pct)}${x.a.detalle.length > 1 ? ` · ${fmtQ(d.comision)}` : ''}</div>`).join('') : ''}</td>
                    <td class="num fw-semibold">${textoValorCuadre(ind, x.a)}</td><td class="num">${variacionCuadre(ind, x.a, x.p)}</td></tr>`).join('')}</tbody></table></details>`;
            }).join('');
            return `<div class="col-md-6 col-xl-4"><div class="card kpi h-100"><div class="card-body">
                <div class="kpi-titulo"><i class="bi bi-${ind.icono}"></i> ${ind.titulo}</div>
                <div class="d-flex align-items-baseline justify-content-between gap-2 flex-wrap">
                  <div class="kpi-valor">${textoValorCuadre(ind, actual)}</div>${variacionCuadre(ind, actual, previo)}</div>
                <div class="kpi-sub mb-2">${sub}</div>${detalle}
              </div></div></div>`;
        }).join('');
        return `<section class="cuadre-mes mb-4">
            <h3 class="cuadre-mes-titulo">${nombreMes(mes)}${mes === mesHoy ? ' <span class="badge text-bg-warning">en curso</span>' : ''}</h3>
            <div class="row g-3">${tarjetas}</div></section>`;
    }).join('') || '<div class="card"><div class="card-body text-muted">No hay meses en ese rango.</div></div>';
}

function exportarCuadre() {
    const desde = $('cuaDesde').value + '-01', hasta = $('cuaHasta').value + '-01';
    const filas = cuadreFilas.filter(r => r.mes >= desde && r.mes <= hasta);
    exportarExcel('Cuadre_tiendas', 'Cuadre de tiendas', filas.map(r => ({
        'Mes': nombreMes(r.mes), 'Por': { tienda: 'Tienda', vendedor: 'Vendedor', usuario: 'Usuario (caja)', metodo: 'Método de pago' }[r.dimension] || r.dimension, 'Tienda / Vendedor / Usuario / Método': r.clave,
        'Cartera al cierre': r.cartera === null ? null : num(r.cartera), 'Inventario g al cierre': r.inventario_gr === null ? null : num(r.inventario_gr),
        'Ventas g': num(r.ventas_gr), 'Ventas Q': num(r.ventas_q), 'Comisión Q': num(r.comision),
        'Meta Q': r.meta === null ? null : num(r.meta),
        'Cumplimiento %': num(r.meta) > 0 ? Math.round(num(r.ventas_q) / num(r.meta) * 1000) / 10 : null,
        'Caja al cierre Q': r.caja == null ? null : num(r.caja), 'Caja entradas del mes': r.caja_entradas == null ? null : num(r.caja_entradas),
        'Caja salidas del mes': r.caja_salidas == null ? null : num(r.caja_salidas),
        'Recaudo Q': r.recaudo == null ? null : num(r.recaudo), 'Recaudo de ventas en efectivo Q': r.recaudo_efectivo == null ? null : num(r.recaudo_efectivo),
        'Esquema de comisión': r.esquema || null, 'Tramo de comisión %': r.comision_pct == null ? null : num(r.comision_pct),
        'Cumplimiento evaluado %': r.cumplimiento == null ? null : num(r.cumplimiento),
    })));
}

// ---------------------------------------------------------------- datos en bruto (administradores)
const TABLAS_DATOS = [
    { tabla: 'ventas', titulo: 'Ventas', orden: 'cliente_id,id' },
    { tabla: 'pagos', titulo: 'Pagos', orden: 'cliente_id,id' },
    { tabla: 'clientes', titulo: 'Clientes', orden: 'id' },
    { tabla: 'cartera_clientes', titulo: 'Cartera por cliente', orden: 'codigo' },
    { tabla: 'estado_cuenta', titulo: 'Estado de cuenta (todos)', orden: 'cliente_id,fecha,ref_id' },
    { tabla: 'pagos_detalle', titulo: 'Pagos recibidos (detalle)', orden: 'cliente_id,fecha_pago,id' },
    { tabla: 'cartera_detalle', titulo: 'Cartera por envío', orden: 'cliente_id,envio' },
    { tabla: 'devoluciones', titulo: 'Devoluciones', orden: 'id' },
    { tabla: 'ingresos_inventario', titulo: 'Ingresos de inventario', orden: 'id' },
    { tabla: 'devoluciones_oficina', titulo: 'Devolución a oficina', orden: 'id' },
    { tabla: 'inventario_items', titulo: 'Inventario (configuración)', orden: 'id' },
    { tabla: 'inventario', titulo: 'Inventario (saldos)', orden: 'tienda' },
    { tabla: 'inventario_movimientos', titulo: 'Inventario (movimientos)', orden: 'fecha' },
    { tabla: 'caja_menor', titulo: 'Caja menor', orden: 'usuario_id,fecha,id' },
    { tabla: 'tiendas', titulo: 'Maestro: Tiendas', orden: 'orden' },
    { tabla: 'vendedores', titulo: 'Maestro: Vendedores', orden: 'orden' },
    { tabla: 'tipos', titulo: 'Maestro: Tipos', orden: 'orden' },
    { tabla: 'productos', titulo: 'Referencias (productos)', orden: 'orden' },
    { tabla: 'metodos_pago', titulo: 'Maestro: Métodos de pago', orden: 'orden' },
    { tabla: 'departamentos', titulo: 'Maestro: Departamentos', orden: 'orden' },
    { tabla: 'perfiles', titulo: 'Usuarios', orden: 'nombre' },
    { tabla: 'coordenadas', titulo: 'Coordenadas', orden: 'departamento' },
];
const MAX_FILAS_PANTALLA = 500;
const tablaDatosActual = () => TABLAS_DATOS[Number($('datosTabla').value) || 0];

function loadDatos() {
    const t = tablaDatosActual();
    run(async () => {
        datosFilas = await fetchAll(() => t.orden.split(',').reduce((q, c) => q.order(c), sb.from(t.tabla).select('*')));
        filterDatos();
    });
}

function datosFiltrados() {
    const q = norm($('filterDatos').value);
    return q ? datosFilas.filter(r => Object.values(r).some(v => norm(v).includes(q))) : datosFilas;
}

function filterDatos() {
    const d = datosFiltrados();
    const cols = datosFilas.length ? Object.keys(datosFilas[0]) : [];
    $('datosTableHead').innerHTML = `<tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>`;
    $('datosTableBody').innerHTML = d.slice(0, MAX_FILAS_PANTALLA).map(r =>
        `<tr>${cols.map(c => `<td class="${typeof r[c] === 'number' ? 'num' : ''}">${esc(r[c])}</td>`).join('')}</tr>`).join('');
    $('datosInfo').textContent = `${d.length} de ${datosFilas.length} registros` +
        (d.length > MAX_FILAS_PANTALLA ? ` (se muestran los primeros ${MAX_FILAS_PANTALLA}; la exportación incluye todos)` : '');
}

function exportDatos() {
    const t = tablaDatosActual();
    // Las fechas yyyy-mm-dd se exportan como fechas de Excel
    exportarExcel(t.titulo.replace(/[^\wÁÉÍÓÚáéíóúñÑ]+/g, '_'), t.titulo, datosFiltrados().map(r =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [k, /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') ? aFecha(v) : v]))));
}

// ---------------------------------------------------------------- historial del administrador
// Ver, editar y eliminar cualquier registro. Tipos de campo: texto, larga, fecha, fechahora, num,
// dinero, codigo, tienda, vendedor, tipo, metodo, departamento, usuario, solo (no editable) o una lista.
const HISTORIALES = [
    { id: 'ventas', titulo: 'Ventas', tabla: 'ventas', fecha: 'fecha_venta', porCodigo: 'cliente_id', orden: [['fecha_venta', false], ['id', false]],
      campos: [['id', 'N°', 'solo'], ['fecha_venta', 'Fecha', 'fecha'], ['pedido_id', 'Pedido'], ['envio', 'Envío'], ['factura', 'Factura'],
               ['tienda', 'Tienda / Bodega', 'tienda'], ['vendedor', 'Vendedor', 'vendedor'], ['cliente_id', 'Código cliente', 'codigo'],
               ['cliente', 'Cliente'], ['documento_cliente', 'DPI / NIT'], ['tipo', 'Tipo (material)', 'tipo'], ['forma_pago', 'Forma de pago', ['CREDITO', 'EFECTIVO']], ['cantidad', 'Cantidad', 'num'],
               ['valor_unitario', 'Valor unitario', 'dinero'], ['valor_total', 'Valor total', 'dinero'], ['fecha_vencimiento', 'Vencimiento', 'fecha'],
               ['nota_importacion', 'Nota', 'larga'], ['creado_por', 'Registrado por', 'usuario'], ['created_at', 'Creado el', 'solo-fechahora']] },
    { id: 'pagos', titulo: 'Pagos recibidos', tabla: 'pagos', fecha: 'fecha_pago', porCodigo: 'cliente_id', orden: [['fecha_pago', false], ['id', false]],
      campos: [['id', 'N°', 'solo'], ['fecha_pago', 'Fecha de pago', 'fecha'], ['cliente_id', 'Código cliente', 'codigo'], ['envio', 'Envío'],
               ['metodo_pago', 'Método de pago', 'metodo'], ['valor_pagado', 'Valor', 'dinero'], ['boleta', 'Boleta'], ['factura', 'Factura'],
               ['vendedor', 'Vendedor', 'vendedor'], ['nit', 'NIT'], ['confirmacion', 'Confirmación'], ['contabilidad', 'Contabilidad'],
               ['observaciones', 'Observaciones', 'larga'], ['creado_por', 'Registrado por', 'usuario'], ['created_at', 'Creado el', 'solo-fechahora']] },
    { id: 'compras', titulo: 'Compras y cargas de inventario', tabla: 'ingresos_inventario', fecha: 'fecha', orden: [['fecha', false], ['id', false]],
      campos: [['id', 'N°', 'solo'], ['fecha', 'Fecha', 'fecha'], ['tienda', 'Tienda / Bodega', 'tienda'], ['producto', 'Tipo (material)', 'tipo'],
               ['concepto', 'Concepto'], ['entrada', 'Entrada', 'num'], ['salida', 'Salida', 'num'], ['observaciones', 'Observaciones', 'larga'],
               ['traslado_id', 'N° traslado', 'solo'], ['creado_por', 'Registrado por', 'usuario'], ['created_at', 'Creado el', 'solo-fechahora']] },
    { id: 'traslados', titulo: 'Traslados entre bodegas', tabla: 'traslados', fecha: 'fecha_envio', orden: [['id', false]],
      nota: 'Al eliminar un traslado también se eliminan sus movimientos de inventario. Editarlo no cambia esos movimientos: revíselos en "Compras y cargas".',
      campos: [['id', 'N°', 'solo'], ['fecha_envio', 'Fecha de envío', 'fecha'], ['origen', 'Origen', 'tienda'], ['destino', 'Destino', 'tienda'],
               ['producto', 'Tipo (material)', 'tipo'], ['cantidad', 'Cantidad', 'num'], ['estado', 'Estado', ['ENVIADO', 'RECIBIDO', 'ANULADO']],
               ['observaciones', 'Observaciones', 'larga'], ['enviado_por', 'Envió', 'usuario'], ['fecha_recepcion', 'Recibido el', 'fechahora'],
               ['recibido_por', 'Recibió', 'usuario'], ['obs_recepcion', 'Observaciones de recepción', 'larga']] },
    { id: 'devoluciones', titulo: 'Devoluciones de clientes', tabla: 'devoluciones', fecha: 'fecha_devolucion', orden: [['fecha_devolucion', false], ['id', false]],
      campos: [['id', 'N°', 'solo'], ['fecha_devolucion', 'Fecha', 'fecha'], ['tienda', 'Tienda / Bodega', 'tienda'], ['pedido_id', 'Pedido'],
               ['envio', 'Envío'], ['factura', 'Factura'], ['producto', 'Tipo (material)', 'tipo'], ['valor', 'Valor', 'dinero'],
               ['gramos', 'Gramos', 'num'], ['motivo', 'Motivo', 'larga'], ['creado_por', 'Registrado por', 'usuario']] },
    { id: 'devoluciones_oficina', titulo: 'Devoluciones a oficina', tabla: 'devoluciones_oficina', fecha: 'fecha_devolucion', orden: [['fecha_devolucion', false], ['id', false]],
      campos: [['id', 'N°', 'solo'], ['fecha_devolucion', 'Fecha', 'fecha'], ['tienda', 'Tienda / Bodega', 'tienda'],
               ['producto', 'Tipo (material)', 'tipo'], ['cantidad', 'Cantidad', 'num']] },
    { id: 'caja', titulo: 'Caja menor', tabla: 'caja_menor', fecha: 'fecha', orden: [['fecha', false], ['id', false]],
      nota: 'Las entradas por venta en efectivo (origen VENTA) siguen a su pedido: al editar o eliminar la venta se ajustan solas.',
      campos: [['id', 'N°', 'solo'], ['fecha', 'Fecha', 'fecha'], ['usuario_id', 'Caja de', 'usuario'], ['tipo', 'Movimiento', ['ENTRADA', 'SALIDA']],
               ['origen', 'Origen', 'solo'], ['valor', 'Valor', 'dinero'], ['concepto', 'Concepto'], ['observaciones', 'Observaciones', 'larga'],
               ['pedido_id', 'Pedido', 'solo'], ['creado_por', 'Registrado por', 'usuario'], ['created_at', 'Creado el', 'solo-fechahora']] },
    { id: 'clientes', titulo: 'Clientes', tabla: 'clientes', fecha: 'created_at', porCodigo: 'id', orden: [['id']],
      nota: 'Si cambia el dueño a un vendedor con rango, el cliente pasa a un código de ese rango. Al eliminar un cliente, sus ventas y pagos se conservan con el código anterior.',
      campos: [['id', 'Código', 'solo'], ['consecutivo', 'Consecutivo', 'num'], ['nombre', 'Nombre'], ['tipo_cliente', 'Tipo de cliente', ['MINORISTA', 'MAYORISTA']],
               ['dpi', 'DPI'], ['nit', 'NIT'], ['nit2', 'NIT 2'], ['telefono', 'Teléfono'], ['telefono2', 'Otro teléfono'], ['correo', 'Correo'],
               ['direccion', 'Dirección', 'larga'], ['departamento', 'Departamento', 'departamento'], ['fecha_nacimiento', 'Fecha de nacimiento', 'fecha'],
               ['codigo_cliente', 'Referencia anterior'], ['creado_por', 'Vendedor dueño', 'usuario'], ['nota_importacion', 'Nota', 'larga'],
               ['created_at', 'Creado el', 'solo-fechahora']] },
    { id: 'saldos_inventario', titulo: 'Saldos de inventario (solo lectura)', tabla: 'inventario', soloLectura: true, orden: [['tienda'], ['producto']],
      nota: 'Los saldos se calculan con las cargas, traslados y ventas: para corregirlos edite esos registros.',
      campos: [['tienda', 'Tienda / Bodega'], ['producto', 'Tipo (material)'], ['unidad', 'Unidad'], ['fecha_inicio', 'Control desde', 'fecha'],
               ['entradas', 'Entradas', 'num'], ['salidas', 'Salidas', 'num'], ['saldo', 'Saldo', 'num']] },
    { id: 'saldos_cartera', titulo: 'Saldos de cartera por cliente (solo lectura)', tabla: 'cartera_clientes', soloLectura: true, porCodigo: 'codigo', orden: [['codigo']],
      nota: 'La cartera se calcula con las ventas, pagos y devoluciones: para corregirla edite esos registros.',
      campos: [['codigo', 'Código', 'codigo'], ['nombre', 'Cliente'], ['vendedor', 'Vendedor'], ['total_ventas', 'Compras', 'dinero'],
               ['total_pagos', 'Pagos', 'dinero'], ['saldo', 'Saldo', 'dinero'], ['ultima_venta', 'Última venta', 'fecha'], ['ultimo_pago', 'Último pago', 'fecha']] },
].map(h => ({ ...h, campos: h.campos.map(([campo, titulo, tipo = 'texto']) => ({ campo, titulo, tipo })) }));

let hisFilas = [], hisEditando = null, historialModal;
const historialActual = () => HISTORIALES.find(h => h.id === $('hisTabla').value) || HISTORIALES[0];

function construirHistorialAdmin() {
    historialModal = new bootstrap.Modal($('historialModal'));
    $('hisTabla').innerHTML = HISTORIALES.map(h => `<option value="${h.id}">${h.titulo}</option>`).join('');
    $('hisTabla').addEventListener('change', cargarHistorialAdmin);
    ['hisDesde', 'hisHasta'].forEach(id => $(id).addEventListener('change', cargarHistorialAdmin));
    $('hisBuscar').addEventListener('input', renderHistorialAdmin);
    $('hisExportar').addEventListener('click', exportarHistorialAdmin);
    $('hisBody').addEventListener('click', e => {
        const b = e.target.closest('[data-accion]');
        if (!b) return;
        const fila = hisFilas.find(r => String(r.id) === b.dataset.id);
        if (b.dataset.accion === 'editar') abrirEdicionHistorial(fila); else eliminarRegistroHistorial(fila);
    });
    $('hisGuardar').addEventListener('click', guardarEdicionHistorial);
    $('hisEliminarModal').addEventListener('click', () => eliminarRegistroHistorial(hisEditando));
    // Ventas: el total se recalcula al cambiar cantidad o valor unitario
    $('hisCampos').addEventListener('input', e => {
        if (historialActual().tabla !== 'ventas' || !['cantidad', 'valor_unitario'].includes(e.target.name)) return;
        const v = n => num($('hisForm').elements[n].value);
        $('hisForm').elements.valor_total.value = (v('cantidad') * v('valor_unitario')).toFixed(2);
    });
}

function cargarHistorialAdmin() {
    const h = historialActual();
    document.querySelectorAll('#historialAdmin .his-fecha').forEach(e => e.classList.toggle('d-none', !h.fecha));
    $('hisNota').textContent = h.nota || (h.soloLectura ? '' : 'Puede editar o eliminar cualquier registro con los botones de cada fila. No se puede deshacer.');
    const desde = $('hisDesde').value, hasta = $('hisHasta').value;
    run(async () => {
        const filas = await fetchAll(() => {
            let q = sb.from(h.tabla).select('*');
            if (h.fecha && desde) q = q.gte(h.fecha, desde);
            if (h.fecha && hasta) q = h.fecha === 'created_at' ? q.lt(h.fecha, sumarDia(hasta)) : q.lte(h.fecha, hasta);
            return h.orden.reduce((q2, [c, asc = true]) => q2.order(c, { ascending: asc }), q);
        });
        if (!perfiles.length) await cargarPerfiles();
        hisFilas = h.porCodigo ? ordenarPorCodigo(filas, h.porCodigo) : filas;
        renderHistorialAdmin();
    });
}

function valorHistorial(c, v) {
    if (v === null || v === undefined || v === '') return '';
    switch (c.tipo) {
        case 'fecha': return fmtFecha(v);
        case 'fechahora': case 'solo-fechahora': return new Date(v).toLocaleString('es-GT', { timeZone: CFG.ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });
        case 'num': return fmt(v);
        case 'dinero': return fmtQ(v);
        case 'usuario': return nombreUsuario(v) || String(v).slice(0, 8);
        default: return String(v);
    }
}

function historialFiltrado() {
    const h = historialActual(), q = norm($('hisBuscar').value);
    return q ? hisFilas.filter(r => h.campos.some(c => norm(valorHistorial(c, r[c.campo])).includes(q))) : hisFilas;
}

const MAX_FILAS_HISTORIAL = 500;
function renderHistorialAdmin() {
    const h = historialActual(), d = historialFiltrado();
    const derecha = c => ['num', 'dinero', 'codigo'].includes(c.tipo) || c.campo === 'id' ? ' class="num"' : '';
    $('hisHead').innerHTML = `<tr>${h.campos.map(c => `<th${derecha(c)}>${esc(c.titulo)}</th>`).join('')}${h.soloLectura ? '' : '<th></th>'}</tr>`;
    $('hisBody').innerHTML = d.slice(0, MAX_FILAS_HISTORIAL).map(r => `<tr>${h.campos.map(c =>
        `<td${derecha(c)}${c.tipo === 'larga' ? ' class="text-truncate" style="max-width: 220px"' : ''}>${esc(valorHistorial(c, r[c.campo]))}</td>`).join('')}
        ${h.soloLectura ? '' : `<td class="text-nowrap text-end">
          <button type="button" class="btn btn-outline-secondary btn-sm" data-accion="editar" data-id="${r.id}" title="Editar"><i class="bi bi-pencil"></i></button>
          <button type="button" class="btn btn-outline-danger btn-sm" data-accion="eliminar" data-id="${r.id}" title="Eliminar"><i class="bi bi-trash"></i></button></td>`}</tr>`).join('')
        || `<tr><td colspan="${h.campos.length + 1}" class="text-muted">Sin registros</td></tr>`;
    $('hisInfo').textContent = `${d.length} registro(s)` + (d.length > MAX_FILAS_HISTORIAL ? ` · en pantalla se muestran ${MAX_FILAS_HISTORIAL}; use el buscador o las fechas (el Excel incluye todos)` : '');
}

function exportarHistorialAdmin() {
    const h = historialActual();
    exportarExcel(`Historial_${h.id}`, h.titulo, historialFiltrado().map(r => Object.fromEntries(h.campos.map(c => {
        const v = r[c.campo];
        if (v === null || v === undefined || v === '') return [c.titulo, null];
        if (c.tipo === 'fecha') return [c.titulo, aFecha(v)];
        if (['num', 'dinero'].includes(c.tipo)) return [c.titulo, num(v)];
        return [c.titulo, valorHistorial(c, v)];
    }))));
}

// datetime-local <-> ISO
const aFechaHoraLocal = v => { if (!v) return ''; const d = new Date(v); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

function opcionesCampo(c, actual) {
    const listas = { tienda: 'tiendas', vendedor: 'vendedores', tipo: 'tipos', metodo: 'metodos_pago', departamento: 'departamentos' };
    let ops;
    if (Array.isArray(c.tipo)) ops = c.tipo.map(v => [v, v]);
    else if (c.tipo === 'usuario') ops = perfiles.map(p => [p.id, p.nombre || p.usuario]);
    else ops = maestros[listas[c.tipo]].map(x => [x.nombre, x.nombre + (x.activo === false ? ' (inactivo)' : '')]);
    if (actual && !ops.some(([v]) => v === actual)) ops.push([actual, actual]);
    return `<option value="">(vacío)</option>` + ops.map(([v, t]) => `<option value="${esc(v)}" ${v === actual ? 'selected' : ''}>${esc(t)}</option>`).join('');
}

function abrirEdicionHistorial(r) {
    const h = historialActual();
    hisEditando = r;
    $('hisModalTitulo').textContent = `Editar · ${h.titulo} · N° ${r.id}`;
    $('hisCampos').innerHTML = h.campos.map(c => {
        const v = r[c.campo], id = `his-${c.campo}`;
        const etiqueta = `<label class="form-label" for="${id}">${esc(c.titulo)}</label>`;
        let control;
        if (c.tipo === 'solo' || c.tipo === 'solo-fechahora')
            control = `<input type="text" class="form-control" id="${id}" value="${esc(valorHistorial(c, v))}" disabled>`;
        else if (Array.isArray(c.tipo) || ['tienda', 'vendedor', 'tipo', 'metodo', 'departamento', 'usuario'].includes(c.tipo))
            control = `<select class="form-select" id="${id}" name="${c.campo}">${opcionesCampo(c, v ?? '')}</select>`;
        else if (c.tipo === 'larga')
            control = `<textarea class="form-control" id="${id}" name="${c.campo}" rows="2">${esc(v ?? '')}</textarea>`;
        else {
            const tipoInput = { fecha: 'date', fechahora: 'datetime-local', num: 'number', dinero: 'number', codigo: 'number' }[c.tipo] || 'text';
            const valor = c.tipo === 'fecha' ? String(v ?? '').slice(0, 10) : c.tipo === 'fechahora' ? aFechaHoraLocal(v) : (v ?? '');
            control = `<input type="${tipoInput}" class="form-control" id="${id}" name="${c.campo}" value="${esc(valor)}"${tipoInput === 'number' ? ' step="any"' : ''}>`;
        }
        return `<div class="${c.tipo === 'larga' ? 'col-12' : 'col-md-6 col-lg-4'}">${etiqueta}${control}</div>`;
    }).join('');
    historialModal.show();
}

// Solo se envían los campos que cambiaron
function cambiosHistorial() {
    const h = historialActual(), r = hisEditando, datos = {};
    for (const c of h.campos) {
        const el = $('hisForm').elements[c.campo];
        if (!el) continue;
        let nuevo = el.value.trim();
        let antes = r[c.campo] ?? '';
        if (c.tipo === 'fecha') antes = String(antes).slice(0, 10);
        if (c.tipo === 'fechahora') antes = aFechaHoraLocal(antes);
        if (['num', 'dinero', 'codigo'].includes(c.tipo)) { if (nuevo !== '' && antes !== '' && Number(nuevo) === Number(antes)) continue; }
        if (String(nuevo) === String(antes)) continue;
        datos[c.campo] = nuevo === '' ? null
            : ['num', 'dinero', 'codigo'].includes(c.tipo) ? Number(nuevo)
            : c.tipo === 'fechahora' ? new Date(nuevo).toISOString() : nuevo;
    }
    return datos;
}

function guardarEdicionHistorial() {
    const h = historialActual(), datos = cambiosHistorial();
    if (!Object.keys(datos).length) { historialModal.hide(); showAlert('No hubo cambios', 'info'); return; }
    run(async () => {
        const fila = ok(await sb.rpc('admin_editar_registro', { p_tabla: h.tabla, p_id: hisEditando.id, p_datos: datos }));
        const i = hisFilas.findIndex(x => x.id === hisEditando.id);
        if (i >= 0) hisFilas[i] = { ...hisFilas[i], ...fila };
        historialModal.hide();
        renderHistorialAdmin();
        showAlert(`Registro N° ${hisEditando.id} actualizado${fila?.id !== undefined && fila.id !== hisEditando.id ? ` (ahora N° ${fila.id})` : ''}`, 'success');
    });
}

function eliminarRegistroHistorial(r) {
    const h = historialActual();
    if (!r) return;
    const resumen = h.campos.filter(c => c.campo !== 'id').slice(0, 4).map(c => valorHistorial(c, r[c.campo])).filter(Boolean).join(' · ');
    const extra = h.tabla === 'traslados' ? '\n\nTambién se eliminarán sus movimientos de inventario.'
        : h.tabla === 'clientes' ? '\n\nSus ventas y pagos se conservan, pero quedarán sin cliente.' : '';
    if (!confirm(`¿Eliminar definitivamente el registro N° ${r.id} de ${h.titulo}?\n${resumen}${extra}\n\nNo se puede deshacer.`)) return;
    run(async () => {
        ok(await sb.rpc('admin_eliminar_registro', { p_tabla: h.tabla, p_id: r.id }));
        hisFilas = hisFilas.filter(x => x.id !== r.id);
        if (hisEditando?.id === r.id) historialModal.hide();
        renderHistorialAdmin();
        showAlert(`Registro N° ${r.id} eliminado`, 'success');
    });
}

// ---------------------------------------------------------------- reportes (columnas a elección)
// Cada reporte: de dónde salen los datos, qué campo es la fecha y la tienda (para filtrar)
// y sus columnas. tipo: texto | fecha | fechahora | num | dinero | codigo. def: va marcada por defecto.
const REPORTES = [
    {
        id: 'ventas', grupo: 'Ventas', titulo: 'Ventas (detalle por línea)', fuente: 'ventas', fecha: 'fecha_venta', tienda: 'tienda',
        descripcion: 'Cada línea vendida, con su pedido, cliente, tipo y valores.',
        orden: [['fecha_venta', false], ['id', false]], porCodigo: 'cliente_id',
        opciones: [{ id: 'saldosIniciales', texto: 'Incluir saldos iniciales de clientes', excluir: r => r.producto === 'SALDO INICIAL' }],
        columnas: [
            ['fecha_venta', 'Fecha', 'fecha', 1], ['pedido_id', 'Pedido', 'texto', 1], ['envio', 'Envío', 'texto', 1], ['factura', 'Factura'],
            ['tienda', 'Tienda / Bodega', 'texto', 1], ['vendedor', 'Vendedor', 'texto', 1], ['cliente_id', 'Código cliente', 'codigo', 1],
            ['cliente', 'Cliente', 'texto', 1], ['_tipo_cliente', 'Tipo de cliente'], ['_departamento', 'Departamento'],
            ['_dueno', 'Dueño del cliente', 'texto', 0, 'admin'], ['tipo', 'Tipo (material)', 'texto', 1],
            ['forma_pago', 'Forma de pago', 'texto', 1], ['_unidad', 'Unidad'], ['cantidad', 'Cantidad', 'num', 1], ['valor_unitario', 'Valor unitario', 'dinero', 1],
            ['valor_total', 'Valor total', 'dinero', 1], ['fecha_vencimiento', 'Vencimiento', 'fecha'], ['created_at', 'Registrado el', 'fechahora'],
        ],
    },
    {
        id: 'pagos', grupo: 'Ventas', titulo: 'Pagos recibidos', fuente: 'pagos_detalle', fecha: 'fecha_pago',
        descripcion: 'Pagos y abonos de clientes: cuándo, cómo y quién los registró.',
        orden: [['fecha_pago', false], ['id', false]], porCodigo: 'cliente_id',
        columnas: [
            ['fecha_pago', 'Fecha de pago', 'fecha', 1], ['cliente_id', 'Código cliente', 'codigo', 1], ['cliente', 'Cliente', 'texto', 1],
            ['_dueno', 'Dueño del cliente', 'texto', 0, 'admin'], ['metodo_pago', 'Método de pago', 'texto', 1], ['valor_pagado', 'Valor', 'dinero', 1],
            ['boleta', 'Boleta', 'texto', 1], ['envio', 'Envío'], ['vendedor', 'Vendedor'], ['registrado_por', 'Registrado por', 'texto', 1],
            ['observaciones', 'Observaciones'], ['created_at', 'Registrado el', 'fechahora'],
        ],
    },
    {
        id: 'compras', grupo: 'Inventario', titulo: 'Compras y cargas de inventario', fuente: 'ingresos_inventario', fecha: 'fecha', tienda: 'tienda',
        descripcion: 'Entradas (compras, inventario inicial, traslados recibidos) y salidas manuales registradas en Cargar Inventario.',
        orden: [['fecha', false], ['id', false]],
        opciones: [{ id: 'soloEntradas', texto: 'Solo entradas (compras)', incluir: r => num(r.entrada) > 0 }],
        columnas: [
            ['fecha', 'Fecha', 'fecha', 1], ['tienda', 'Tienda / Bodega', 'texto', 1], ['producto', 'Tipo (material)', 'texto', 1],
            ['_unidad', 'Unidad', 'texto', 1], ['concepto', 'Concepto', 'texto', 1], ['entrada', 'Entrada', 'num', 1], ['salida', 'Salida', 'num', 1],
            ['_origen', 'Origen'], ['traslado_id', 'N° traslado'], ['observaciones', 'Observaciones', 'texto', 1], ['created_at', 'Registrado el', 'fechahora'],
        ],
    },
    {
        id: 'inventario', grupo: 'Inventario', titulo: 'Saldos de inventario', fuente: 'inventario', tienda: 'tienda',
        descripcion: 'Saldo actual por tienda/bodega y tipo (entradas menos ventas y salidas).',
        orden: [['tienda'], ['producto']],
        opciones: [{ id: 'conSaldo', texto: 'Solo con saldo distinto de cero', incluir: r => Math.abs(num(r.saldo)) > 0.005 }],
        columnas: [
            ['tienda', 'Tienda / Bodega', 'texto', 1], ['producto', 'Tipo (material)', 'texto', 1],
            ['unidad', 'Unidad', 'texto', 1], ['fecha_inicio', 'Control desde', 'fecha'], ['entradas', 'Entradas', 'num', 1],
            ['salidas', 'Salidas', 'num', 1], ['saldo', 'Saldo', 'num', 1],
        ],
    },
    {
        id: 'movimientos', grupo: 'Inventario', titulo: 'Movimientos de inventario (kardex)', fuente: 'inventario_movimientos', fecha: 'fecha', tienda: 'tienda',
        descripcion: 'Todas las entradas y salidas: cargas, traslados, ventas y devoluciones a oficina.',
        orden: [['fecha', false], ['origen_id', false]],
        columnas: [
            ['fecha', 'Fecha', 'fecha', 1], ['tienda', 'Tienda / Bodega', 'texto', 1], ['producto', 'Tipo (material)', 'texto', 1], ['_unidad', 'Unidad'],
            ['origen', 'Origen', 'texto', 1], ['detalle', 'Detalle', 'texto', 1], ['entrada', 'Entrada', 'num', 1], ['salida', 'Salida', 'num', 1],
        ],
    },
    {
        id: 'traslados', grupo: 'Inventario', titulo: 'Traslados entre bodegas', fuente: 'traslados', fecha: 'fecha_envio', tienda: ['origen', 'destino'],
        descripcion: 'Envíos entre bodegas con su estado (enviado, recibido o anulado).',
        orden: [['id', false]],
        columnas: [
            ['id', 'N° traslado', 'texto', 1], ['fecha_envio', 'Fecha de envío', 'fecha', 1], ['origen', 'Origen', 'texto', 1], ['destino', 'Destino', 'texto', 1],
            ['producto', 'Tipo (material)', 'texto', 1], ['cantidad', 'Cantidad', 'num', 1], ['estado', 'Estado', 'texto', 1], ['observaciones', 'Observaciones'],
            ['fecha_recepcion', 'Recibido el', 'fechahora', 1], ['obs_recepcion', 'Observaciones de recepción'],
        ],
    },
    {
        id: 'cartera', grupo: 'Cartera', titulo: 'Cartera por cliente', fuente: 'cartera_clientes',
        descripcion: 'Compras, pagos y saldo pendiente de cada cliente.',
        orden: [['codigo']], porCodigo: 'codigo',
        opciones: [{ id: 'conSaldo', texto: 'Solo clientes con saldo pendiente', incluir: r => num(r.saldo) > 0.005, def: true }],
        columnas: [
            ['codigo', 'Código cliente', 'codigo', 1], ['nombre', 'Cliente', 'texto', 1], ['vendedor', 'Vendedor', 'texto', 1, 'admin'],
            ['dpi', 'DPI'], ['nit', 'NIT'], ['telefono', 'Teléfono', 'texto', 1], ['total_ventas', 'Compras', 'dinero', 1],
            ['total_pagos', 'Pagos', 'dinero', 1], ['saldo', 'Saldo', 'dinero', 1], ['ultima_venta', 'Última venta', 'fecha', 1], ['ultimo_pago', 'Último pago', 'fecha', 1],
        ],
    },
    {
        id: 'cartera_envio', grupo: 'Cartera', titulo: 'Cartera por envío', fuente: 'cartera_detalle', fecha: 'fecha_venta', tienda: 'tienda',
        descripcion: 'Saldo de cada envío: valor vendido menos pagos y devoluciones aplicados a ese envío.',
        orden: [['fecha_venta', false], ['envio']], porCodigo: 'cliente_id',
        opciones: [{ id: 'conSaldo', texto: 'Solo envíos con saldo pendiente', incluir: r => num(r.cartera) > 0.005, def: true }],
        columnas: [
            ['fecha_venta', 'Fecha', 'fecha', 1], ['tienda', 'Tienda / Bodega', 'texto', 1], ['cliente_id', 'Código cliente', 'codigo', 1],
            ['cliente', 'Cliente', 'texto', 1], ['vendedor', 'Vendedor', 'texto', 1, 'admin'], ['envio', 'Envío', 'texto', 1],
            ['valor_venta', 'Venta', 'dinero', 1], ['valor_pago', 'Pagos', 'dinero', 1], ['cartera', 'Saldo', 'dinero', 1],
        ],
    },
    {
        id: 'estado_cuenta', grupo: 'Cartera', titulo: 'Estado de cuenta (todos los clientes)', fuente: 'estado_cuenta', fecha: 'fecha',
        descripcion: 'Cargos (ventas) y abonos (pagos y devoluciones) de todos los clientes, en orden.',
        orden: [['cliente_id'], ['fecha'], ['ref_id']], porCodigo: 'cliente_id',
        columnas: [
            ['cliente_id', 'Código cliente', 'codigo', 1], ['_cliente', 'Cliente', 'texto', 1], ['fecha', 'Fecha', 'fecha', 1],
            ['movimiento', 'Movimiento', 'texto', 1], ['detalle', 'Detalle', 'texto', 1], ['metodo_pago', 'Método de pago'],
            ['cargo', 'Cargo', 'dinero', 1], ['abono', 'Abono', 'dinero', 1],
        ],
    },
    {
        // Datos del cuadre (solo administrador): un registro por mes y vendedor
        id: 'comisiones', grupo: 'Comisiones', titulo: 'Comisiones por vendedor (mensual)', soloAdmin: true, fecha: 'mes', tienda: 'tienda',
        descripcion: 'Por cada mes, vendedor y esquema: ventas y meta evaluadas (las del grupo en esquemas grupales), cumplimiento, tramo aplicado y comisión. Quien tiene varios esquemas sale en varias filas. Las fechas eligen los meses (sin fechas: últimos 12 meses).',
        orden: [],
        opciones: [{ id: 'conMovimiento', texto: 'Solo vendedores con ventas o comisión en el mes', incluir: r => num(r.ventas_q) > 0 || num(r.comision) > 0, def: true }],
        cargar: async ({ desde, hasta, tienda }) => {
            const hoy = hoyISO();
            const ini = desde || new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)) - 12, 1)).toISOString().slice(0, 10);
            const filas = ok(await sb.rpc('cuadre_tiendas', { p_desde: ini, p_hasta: hasta || hoy, p_tienda: tienda || null }));
            const gr = {};
            filas.filter(r => r.dimension === 'vendedor').forEach(r => gr[`${String(r.mes).slice(0, 10)}|${r.clave}`] = r.ventas_gr);
            return filas.filter(r => r.dimension === 'comision')
                .map(r => ({ ...r, ventas_gr: gr[`${String(r.mes).slice(0, 10)}|${r.clave}`] ?? null, mes: String(r.mes).slice(0, 10), _mes: nombreMes(String(r.mes).slice(0, 10)) }))
                .sort((a, b) => b.mes.localeCompare(a.mes) || a.clave.localeCompare(b.clave) || String(a.esquema).localeCompare(String(b.esquema)));
        },
        columnas: [
            ['_mes', 'Mes', 'texto', 1], ['clave', 'Vendedor', 'texto', 1], ['esquema', 'Esquema', 'texto', 1],
            ['ventas_gr', 'Gramos vendidos', 'num', 1], ['ventas_q', 'Cobrado evaluado', 'dinero', 1], ['meta', 'Meta evaluada', 'dinero', 1],
            ['cumplimiento', 'Cumplimiento', 'pct', 1], ['precio_gramo', 'Precio prom. gramo', 'dinero', 1], ['comision_pct', 'Tramo aplicado', 'pct', 1], ['comision', 'Comisión', 'dinero', 1],
        ],
    },
    {
        id: 'caja', grupo: 'Caja menor', titulo: 'Caja menor (movimientos)', fuente: 'caja_menor_detalle', fecha: 'fecha',
        descripcion: 'Entradas (ventas en efectivo y manuales) y salidas de la caja menor de cada usuario.',
        orden: [['fecha', false], ['id', false]],
        columnas: [
            ['fecha', 'Fecha', 'fecha', 1], ['usuario', 'Caja de', 'texto', 1], ['tienda', 'Tienda / Bodega'], ['tipo', 'Movimiento', 'texto', 1],
            ['origen', 'Origen', 'texto', 1], ['concepto', 'Concepto', 'texto', 1], ['pedido_id', 'Pedido'], ['valor', 'Valor', 'dinero', 1],
            ['observaciones', 'Observaciones'], ['registrado_por', 'Registrado por'], ['created_at', 'Registrado el', 'fechahora'],
        ],
    },
    {
        id: 'clientes', grupo: 'Clientes', titulo: 'Listado de clientes', fuente: 'clientes', fecha: 'created_at',
        descripcion: 'Datos de los clientes. El filtro de fechas se aplica a la fecha de creación.',
        orden: [['id']], porCodigo: 'id',
        columnas: [
            ['id', 'Código cliente', 'codigo', 1], ['nombre', 'Nombre', 'texto', 1], ['tipo_cliente', 'Tipo de cliente', 'texto', 1],
            ['dpi', 'DPI', 'texto', 1], ['nit', 'NIT', 'texto', 1], ['telefono', 'Teléfono', 'texto', 1], ['telefono2', 'Otro teléfono'],
            ['correo', 'Correo'], ['direccion', 'Dirección'], ['departamento', 'Departamento', 'texto', 1], ['fecha_nacimiento', 'Fecha de nacimiento', 'fecha'],
            ['_dueno', 'Vendedor dueño', 'texto', 1, 'admin'], ['created_at', 'Creado el', 'fechahora'],
        ],
    },
].map(r => ({ ...r, columnas: r.columnas.map(([campo, titulo, tipo = 'texto', def = 0, solo]) => ({ campo, titulo, tipo, def: !!def, solo })) }));

let repFilas = [], repColumnas = [];   // filas del último reporte generado y columnas en su orden
let repGenerado = false;
const reporteActual = () => REPORTES.find(r => r.id === $('repTipo').value) || REPORTES[0];
const columnasDisponibles = rep => rep.columnas.filter(c => c.solo !== 'admin' || veEquipo());
const claveColumnas = rep => `ariga.reporte.${rep.id}`;

function pintarTiposReporte() {
    const v = $('repTipo').value;
    const lista = REPORTES.filter(r => !r.soloAdmin || esAdmin());
    const grupos = [...new Set(lista.map(r => r.grupo))];
    $('repTipo').innerHTML = grupos.map(g => `<optgroup label="${g}">${lista.filter(r => r.grupo === g)
        .map(r => `<option value="${r.id}">${r.titulo}</option>`).join('')}</optgroup>`).join('');
    if (lista.some(r => r.id === v)) $('repTipo').value = v;
}

function construirReportes() {
    pintarTiposReporte();
    $('repTipo').addEventListener('change', () => elegirReporte(true));
    $('repGenerar').addEventListener('click', generarReporte);
    $('repExportar').addEventListener('click', exportarReporte);
    $('repBuscar').addEventListener('input', renderReporte);
    $('repOpciones').addEventListener('change', renderReporte);
    $('repColumnas').addEventListener('change', e => { if (e.target.matches('input[type=checkbox]')) columnasCambiaron(); });
    $('repColumnas').addEventListener('click', e => {
        const b = e.target.closest('[data-mover]');
        if (!b) return;
        const li = b.closest('li'), otro = b.dataset.mover === 'arriba' ? li.previousElementSibling : li.nextElementSibling;
        if (!otro) return;
        if (b.dataset.mover === 'arriba') li.parentNode.insertBefore(li, otro); else li.parentNode.insertBefore(otro, li);
        b.focus();
        columnasCambiaron();
    });
    const marcar = fn => e => { e.preventDefault(); $('repColumnas').querySelectorAll('li').forEach(li => li.querySelector('input').checked = fn(li.dataset.campo)); columnasCambiaron(); };
    $('repColTodas').addEventListener('click', marcar(() => true));
    $('repColNinguna').addEventListener('click', marcar(() => false));
    $('repColDefecto').addEventListener('click', e => {
        e.preventDefault();
        try { localStorage.removeItem(claveColumnas(reporteActual())); } catch { /* sin almacenamiento */ }
        pintarColumnas(reporteActual());
        columnasCambiaron();
    });
    $('reportes-tab').addEventListener('shown.bs.tab', () => {
        const antes = $('repTipo').value;
        pintarTiposReporte();
        if (!$('repColumnas').children.length || $('repTipo').value !== antes) elegirReporte(!!$('repColumnas').children.length);
    });
}

// Al cambiar de reporte: filtros que aplican, opciones y columnas (las guardadas o las de defecto)
function elegirReporte(limpiar) {
    const rep = reporteActual();
    $('repDescripcion').textContent = rep.descripcion;
    document.querySelectorAll('#reportes .rep-fecha').forEach(e => e.classList.toggle('d-none', !rep.fecha));
    document.querySelectorAll('#reportes .rep-tienda').forEach(e => e.classList.toggle('d-none', !rep.tienda));
    $('repOpciones').innerHTML = (rep.opciones || []).map(o => `<div class="form-check"><input class="form-check-input" type="checkbox" id="repOp-${o.id}" ${o.def ? 'checked' : ''}>
        <label class="form-check-label" for="repOp-${o.id}">${o.texto}</label></div>`).join('');
    pintarColumnas(rep);
    if (limpiar) {
        repFilas = [];
        repGenerado = false;
        $('repTabla').classList.add('d-none');
        $('repExportar').disabled = true;
        $('repTitulo').textContent = rep.titulo;
        $('repInfo').innerHTML = 'Pulse <strong>Generar reporte</strong>.';
    }
    columnasCambiaron(false);
}

function pintarColumnas(rep) {
    const disp = columnasDisponibles(rep);
    let guardadas = null;
    try { guardadas = JSON.parse(localStorage.getItem(claveColumnas(rep))); } catch { guardadas = null; }
    // Orden guardado primero; las columnas nuevas (que no estaban guardadas) al final con su valor por defecto
    const lista = Array.isArray(guardadas)
        ? [...guardadas.map(g => ({ ...disp.find(c => c.campo === g.campo), activa: g.activa })).filter(c => c.campo),
           ...disp.filter(c => !guardadas.some(g => g.campo === c.campo)).map(c => ({ ...c, activa: c.def }))]
        : disp.map(c => ({ ...c, activa: c.def }));
    $('repColumnas').innerHTML = lista.map(c => `<li class="list-group-item" data-campo="${c.campo}">
        <input class="form-check-input" type="checkbox" id="repCol-${c.campo}" ${c.activa ? 'checked' : ''}>
        <label class="form-check-label" for="repCol-${c.campo}">${esc(c.titulo)}</label>
        <span class="rep-mover"><button type="button" class="btn-icono-claro" data-mover="arriba" title="Subir" aria-label="Subir ${esc(c.titulo)}"><i class="bi bi-chevron-up"></i></button>
        <button type="button" class="btn-icono-claro" data-mover="abajo" title="Bajar" aria-label="Bajar ${esc(c.titulo)}"><i class="bi bi-chevron-down"></i></button></span></li>`).join('');
}

function columnasCambiaron(guardar = true) {
    const rep = reporteActual();
    const items = [...$('repColumnas').querySelectorAll('li')].map(li => ({ campo: li.dataset.campo, activa: li.querySelector('input').checked }));
    if (guardar) try { localStorage.setItem(claveColumnas(rep), JSON.stringify(items)); } catch { /* sin almacenamiento */ }
    repColumnas = items.filter(i => i.activa).map(i => rep.columnas.find(c => c.campo === i.campo));
    $('repColumnasCuenta').textContent = `${repColumnas.length} de ${items.length}`;
    renderReporte();
}

function generarReporte() {
    const rep = reporteActual();
    const desde = $('repDesde').value, hasta = $('repHasta').value, tienda = $('repTienda').value;
    if (rep.fecha && desde && hasta && desde > hasta) { showAlert('La fecha "Desde" es posterior a "Hasta".', 'warning'); return; }
    run(async () => {
        const consulta = () => {
            let q = sb.from(rep.fuente).select('*');
            if (rep.fecha && desde) q = q.gte(rep.fecha, desde);
            // created_at es fecha y hora: "hasta" incluye todo ese día
            if (rep.fecha && hasta) q = rep.fecha === 'created_at' ? q.lt(rep.fecha, sumarDia(hasta)) : q.lte(rep.fecha, hasta);
            if (rep.tienda && tienda && !Array.isArray(rep.tienda)) q = q.eq(rep.tienda, tienda);
            return rep.orden.reduce((q2, [c, asc = true]) => q2.order(c, { ascending: asc }), q);
        };
        const [filas] = await Promise.all([
            rep.cargar ? rep.cargar({ desde, hasta, tienda }) : fetchAll(consulta),
            rep.columnas.some(c => ['_dueno', '_tipo_cliente', '_departamento', '_cliente'].includes(c.campo)) ? cargarClientesReporte() : null,
            veEquipo() && !perfiles.length ? cargarPerfiles() : null,
        ]);
        // Traslados: la bodega puede ser el origen o el destino
        repFilas = filas.filter(r => !tienda || !Array.isArray(rep.tienda) || rep.tienda.some(c => r[c] === tienda))
            .map(r => enriquecerFila(rep, r));
        repGenerado = true;
        if (rep.porCodigo) { repFilas.forEach(r => recordarConsecutivo({ id: r[rep.porCodigo], consecutivo: r.consecutivo })); ordenarPorCodigo(repFilas, rep.porCodigo); }
        $('repTitulo').textContent = rep.titulo;
        renderReporte();
    });
}

const sumarDia = iso => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

// Datos de clientes para las columnas calculadas (tipo de cliente, departamento, dueño)
let clientesReporte = {};
async function cargarClientesReporte() {
    const l = await fetchAll(() => sb.from('clientes').select('id,nombre,tipo_cliente,departamento,creado_por,consecutivo').order('id'));
    clientesReporte = Object.fromEntries(l.map(c => [c.id, c]));
    l.forEach(recordarConsecutivo);
}

function enriquecerFila(rep, r) {
    const c = (rep.porCodigo && clientesReporte[r[rep.porCodigo]]) || {};
    const ref = referencias.find(x => norm(x.nombre) === norm(r.producto)) || {};
    return {
        ...r,
        _tipo_cliente: c.tipo_cliente, _departamento: c.departamento, _cliente: c.nombre,
        _dueno: rep.fuente === 'clientes' ? nombreUsuario(r.creado_por) : (c.creado_por ? nombreUsuario(c.creado_por) : ''),
        _tipo: ref.tipo, _unidad: (ref.unidad || '').toLowerCase(),
        _origen: rep.fuente === 'ingresos_inventario' ? (r.traslado_id ? 'TRASLADO' : r.devolucion_id ? 'DEVOLUCIÓN DE CLIENTE' : 'CARGA') : undefined,
    };
}

function repFiltradas() {
    const rep = reporteActual(), q = norm($('repBuscar').value);
    const ops = (rep.opciones || []).map(o => ({ ...o, on: $(`repOp-${o.id}`)?.checked }));
    return repFilas.filter(r => ops.every(o => o.incluir ? (!o.on || o.incluir(r)) : (o.on || !o.excluir(r)))
        && (!q || repColumnas.some(c => norm(valorPantalla(c, r[c.campo])).includes(q)) || coincideCodigo(r[rep.porCodigo], q)));
}

function valorPantalla(c, v) {
    if (v === null || v === undefined || v === '') return '';
    switch (c.tipo) {
        case 'fecha': return fmtFecha(v);
        case 'fechahora': return new Date(v).toLocaleString('es-GT', { timeZone: CFG.ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });
        case 'num': return fmt(v);
        case 'dinero': return fmtQ(v);
        case 'pct': return fmtPct(v);
        case 'codigo': return String(cod(v));
        default: return String(v);
    }
}

function valorExcel(c, v) {
    if (v === null || v === undefined || v === '') return null;
    switch (c.tipo) {
        case 'fecha': return aFecha(v);
        case 'fechahora': return valorPantalla(c, v);
        case 'num': case 'dinero': case 'pct': return num(v);
        case 'codigo': return Number(cod(v)) || cod(v);
        default: return v;
    }
}

const MAX_FILAS_REPORTE = 500;
function renderReporte() {
    if (!repGenerado) return;
    const d = repFiltradas(), cols = repColumnas;
    const derecha = c => ['num', 'dinero', 'codigo', 'pct'].includes(c.tipo) ? ' class="num"' : '';
    $('repHead').innerHTML = `<tr>${cols.map(c => `<th${derecha(c)}>${esc(c.titulo)}</th>`).join('')}</tr>`;
    $('repBody').innerHTML = d.slice(0, MAX_FILAS_REPORTE).map(r => `<tr>${cols.map(c => `<td${derecha(c)}>${esc(valorPantalla(c, r[c.campo]))}</td>`).join('')}</tr>`).join('');
    const sumables = cols.filter(c => c.tipo === 'num' || c.tipo === 'dinero');
    $('repFoot').innerHTML = sumables.length && d.length ? `<tr>${cols.map((c, i) => sumables.includes(c)
        ? `<td class="num fw-semibold">${valorPantalla(c, d.reduce((s, r) => s + num(r[c.campo]), 0))}</td>` : `<td>${i === 0 ? 'Total' : ''}</td>`).join('')}</tr>` : '';
    $('repTabla').classList.toggle('d-none', !cols.length);
    $('repExportar').disabled = !d.length || !cols.length;
    $('repInfo').textContent = !cols.length ? 'Marque al menos una columna.'
        : `${d.length} fila(s)` + (d.length > MAX_FILAS_REPORTE ? ` · en pantalla se muestran ${MAX_FILAS_REPORTE}; el Excel incluye todas` : '') + (d.length ? '' : ' · no hay datos con estos filtros');
}

function exportarReporte() {
    const rep = reporteActual(), cols = repColumnas;
    const filas = repFiltradas().map(r => Object.fromEntries(cols.map(c => [c.titulo, valorExcel(c, r[c.campo])])));
    const rango = rep.fecha && ($('repDesde').value || $('repHasta').value) ? `_${$('repDesde').value || 'inicio'}_a_${$('repHasta').value || 'hoy'}` : '';
    exportarExcel(`Reporte_${rep.id}${rango}`, rep.titulo, filas);
}

// ---------------------------------------------------------------- Excel
// 'yyyy-mm-dd' -> Date local (Excel la muestra como fecha, sin corrimiento de zona)
function aFecha(f) {
    if (!f) return null;
    const [y, m, d] = String(f).slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
}

function exportarExcel(nombre, hoja, filas) {
    if (!filas.length) { showAlert('No hay datos para exportar', 'warning'); return; }
    const ws = XLSX.utils.json_to_sheet(filas);
    const cols = Object.keys(filas[0]);
    // Fechas como número de serie de Excel (evita el corrimiento de un día por zona horaria)
    filas.forEach((r, i) => cols.forEach((c, j) => {
        const v = r[c];
        if (v instanceof Date) {
            const serie = (Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()) - Date.UTC(1899, 11, 30)) / 86400000;
            ws[XLSX.utils.encode_cell({ r: i + 1, c: j })] = { t: 'n', v: serie, z: 'dd/mm/yyyy' };
        }
    }));
    // Ancho de columnas según el contenido
    ws['!cols'] = cols.map(c => ({
        wch: Math.min(50, Math.max(c.length, ...filas.slice(0, 300).map(r =>
            r[c] instanceof Date ? 10 : String(r[c] ?? '').length)) + 2),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, hoja.replace(/[\/?*[\]:]/g, ' ').slice(0, 31));
    XLSX.writeFile(wb, `${nombre}_${hoyISO()}.xlsx`);
}

// ---------------------------------------------------------------- maestros
const MAESTROS = {
    tiendas: { grupo: 'tiendas', nuevo: 'Nueva tienda o bodega', titulo: 'Tiendas y bodegas', icono: 'shop', ayuda: 'Nombre de la nueva tienda o bodega' },
    vendedores: { grupo: 'vendedores', nuevo: 'Nuevo vendedor', titulo: 'Vendedores', icono: 'person-vcard', ayuda: 'Nombre del nuevo vendedor' },
    metodos_pago: { grupo: 'métodos de pago', nuevo: 'Nuevo método de pago', titulo: 'Métodos de pago', icono: 'credit-card', ayuda: 'Nombre del nuevo método de pago' },
    tipos: { grupo: 'productos y servicios', nuevo: 'Nuevo producto o servicio', titulo: 'Productos y servicios', icono: 'gem', ayuda: 'Nuevo producto o servicio (ej. ORO 18K, LIMPIEZA DE JOYAS)' },
    departamentos: { grupo: 'departamentos', nuevo: 'Nuevo departamento', titulo: 'Departamentos', icono: 'geo-alt', ayuda: 'Nuevo departamento' },
};
let maestroEditando = null;   // { m, nombre } del que se está renombrando
// Unidad de un tipo: gramos o unidades, con o sin inventario
// Categoría de cada producto: con inventario (en gramos o unidades) o servicio (se vende sin descontar inventario)
// Solo lo que va en gramos (el oro) lleva inventario en gramos y cuenta en el promedio por gramo
const OPCIONES_UNIDAD = [['GRAMOS', 'Oro · gramos (inventario y promedio por gramo)'], ['UNIDADES', 'Producto · unidades (inventario)'], ['SIN', 'Servicio / sin inventario']];
const unidadDeTipo = x => x.controla_inventario === false ? 'SIN' : (x.unidad || 'GRAMOS');
const datosUnidad = v => v === 'SIN' ? { unidad: 'UNIDADES', controla_inventario: false } : { unidad: v || 'GRAMOS', controla_inventario: true };

// Una pestaña por maestro, cada una con su formulario para agregar, buscador y lista
function construirMaestros() {
    construirPestanaComisiones();
    const claves = Object.keys(MAESTROS);
    $('maestrosPestanas').innerHTML = claves.map((m, i) => `<li class="nav-item"><button class="nav-link ${i ? '' : 'active'}" id="maestro-tab-${m}"
        data-bs-toggle="pill" data-bs-target="#maestro-panel-${m}" type="button"><i class="bi bi-${MAESTROS[m].icono} me-1"></i>${MAESTROS[m].titulo}
        <span class="text-muted small ms-1" id="maestro-n-${m}"></span></button></li>`).join('');
    $('maestrosPaneles').innerHTML = claves.map((m, i) => `<div class="tab-pane fade ${i ? '' : 'show active'}" id="maestro-panel-${m}">
        <div class="card"><div class="card-body">
          <div class="row g-2 mb-3">
            <div class="col-lg-7"><form class="input-group maestro-form" data-maestro="${m}">
              ${m === 'tiendas' ? `<select class="form-select flex-grow-0 w-auto maestro-clase-nueva" aria-label="Tipo"><option value="TIENDA">Tienda</option><option value="BODEGA">Bodega</option></select>` : ''}
              ${m === 'tipos' ? `<select class="form-select flex-grow-0 w-auto maestro-clase-nueva" aria-label="Categoría del artículo">${OPCIONES_UNIDAD.map(([v, t]) => `<option value="${v}" ${v === 'SIN' ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}
              <input type="text" class="form-control" placeholder="${MAESTROS[m].ayuda}" aria-label="${MAESTROS[m].nuevo}" required>
              <button class="btn btn-gold" type="submit"><i class="bi bi-plus-lg"></i> Agregar</button></form></div>
            <div class="col-lg-5"><input type="search" class="form-control maestro-buscar" data-maestro="${m}" placeholder="Buscar en ${MAESTROS[m].grupo}…" aria-label="Buscar"></div>
          </div>
          ${m === 'tipos' ? `<div class="alert alert-light border small py-2 mb-3"><i class="bi bi-info-circle me-1"></i>
            Marque como <b>Oro · gramos</b> solo el oro: es lo único que descuenta inventario en gramos y lo que se usa para el
            <b>promedio de venta por gramo</b>. Broqueles, empaques, mensajería, reparaciones y demás se marcan como
            <b>Servicio / sin inventario</b>: se venden en la misma factura pero no mueven inventario ni afectan el promedio.</div>` : ''}
          <ul class="list-group maestro-lista" id="maestro-${m}"></ul>
        </div></div></div>`).join('');
    $('maestrosPestanas').insertAdjacentHTML('beforeend', `<li class="nav-item solo-admin d-none"><button class="nav-link" id="maestro-tab-comisiones"
        data-bs-toggle="pill" data-bs-target="#maestro-panel-comisiones" type="button"><i class="bi bi-percent me-1"></i>Comisiones</button></li>`);
    $('maestrosPaneles').insertAdjacentHTML('beforeend', PANEL_COMISIONES);
}

function renderMaestro(m) {
    const q = norm(document.querySelector(`.maestro-buscar[data-maestro="${m}"]`)?.value);
    const admin = esAdmin();
    const lista = maestros[m].filter(x => !q || norm(x.nombre).includes(q));
    const n = maestros[m].length, inactivos = maestros[m].filter(x => x.activo === false).length;
    $(`maestro-n-${m}`).textContent = n;
    $(`maestro-${m}`).innerHTML = lista.map(x => {
        const nombre = esc(x.nombre), datos = `data-maestro="${m}" data-nombre="${nombre}"`;
        if (maestroEditando?.m === m && maestroEditando.nombre === x.nombre)
            return `<li class="list-group-item"><form class="maestro-editar-form" ${datos}>
                <input type="text" class="form-control form-control-sm" value="${nombre}" aria-label="Nuevo nombre" required>
                <button type="submit" class="btn btn-gold btn-sm">Guardar</button>
                <button type="button" class="btn btn-outline-secondary btn-sm maestro-cancelar">Cancelar</button></form></li>`;
        const detalle = m === 'tiendas' ? `<small>Usuarios: ${esc(usuariosPorTienda[x.nombre]?.join(', ') || '—')}</small>`
            : m === 'tipos' ? (x.controla_inventario === false
                ? `<small><span class="badge text-bg-info me-1">Servicio</span>no descuenta inventario ni cuenta en el promedio por gramo</small>`
                : (x.unidad || 'GRAMOS') === 'GRAMOS'
                ? `<small><span class="badge text-bg-warning me-1">Oro</span>inventario en gramos · cuenta en el promedio por gramo</small>`
                : `<small>Producto · inventario en unidades · no cuenta en el promedio por gramo</small>`)
            : m === 'vendedores' ? `<small>${planVigente(x.nombre) ? `Plan individual ${planVigente(x.nombre).tipo === 'PRECIO_GRAMO' ? 'por precio del gramo' : `· meta ${fmtQ(planVigente(x.nombre).meta)} cobrada`} · ${esc(textoTramos(planVigente(x.nombre).tramos, planVigente(x.nombre).tipo))}`
                : `${esc(esquemasDe(x.nombre).map(e => e.nombre).join(' + ') || `Comisión fija ${fmtPct(x.comision_pct)}`)}
                · Meta ${fmtQ(x.meta_mensual)}`}${num(x.meta_grupal) > 0 ? ` · Meta grupal ${fmtQ(x.meta_grupal)}` : ''}${x.supervisor ? ` · a cargo de ${esc(x.supervisor)}` : ''}</small>` : '';
        return `<li class="list-group-item ${x.activo === false ? 'inactivo' : ''}">
            <div class="maestro-nombre">${admin ? `<span role="button" class="maestro-editar" ${datos} title="Cambiar nombre">${nombre}</span>` : nombre}${detalle}</div>
            <div class="maestro-acciones">
              ${m === 'tiendas' ? `<select class="form-select form-select-sm maestro-clase" data-nombre="${nombre}" aria-label="Tipo">
                ${['TIENDA', 'BODEGA'].map(c => `<option value="${c}" ${x.clase === c ? 'selected' : ''}>${c === 'TIENDA' ? 'Tienda' : 'Bodega'}</option>`).join('')}</select>` : ''}
              ${m === 'tipos' ? `<select class="form-select form-select-sm maestro-clase maestro-unidad" data-nombre="${nombre}" aria-label="Unidad">
                ${OPCIONES_UNIDAD.map(([v, t]) => `<option value="${v}" ${unidadDeTipo(x) === v ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}
              <div class="form-check form-switch m-0" title="${x.activo === false ? 'Inactivo' : 'Activo'}"><input class="form-check-input maestro-activo" type="checkbox" role="switch" ${datos} ${x.activo === false ? '' : 'checked'} aria-label="Activo"></div>
              ${admin ? `<button type="button" class="btn btn-outline-secondary btn-sm maestro-editar" ${datos} title="Cambiar nombre"><i class="bi bi-pencil"></i></button>` : ''}
              <button type="button" class="btn btn-outline-danger btn-sm maestro-delete" ${datos} title="Eliminar"><i class="bi bi-trash"></i></button>
            </div></li>`;
    }).join('') || `<li class="list-group-item text-muted">${q ? 'Sin coincidencias' : 'Sin registros'}</li>`;
    $(`maestro-n-${m}`).title = inactivos ? `${inactivos} inactivo(s)` : '';
}

function editarMaestro(m, nombre) {
    const antes = maestroEditando?.m;
    maestroEditando = m ? { m, nombre } : null;
    if (antes && antes !== m) renderMaestro(antes);
    if (m || antes) renderMaestro(m || antes);
    if (m) { const i = document.querySelector(`#maestro-${m} .maestro-editar-form input`); i?.focus(); i?.select(); }
}

function renombrarMaestro(form) {
    const { maestro: m, nombre } = form.dataset;
    const nuevo = normalizarNombre(form.querySelector('input').value);
    if (!nuevo) return;
    if (nuevo === nombre) { editarMaestro(null); return; }
    if (!confirm(`¿Cambiar "${nombre}" por "${nuevo}"?\n\nEl nombre se actualizará también en todas las ventas, pagos, cargas y demás registros que lo usan.`)) return;
    run(async () => {
        const guardado = ok(await sb.rpc('renombrar_maestro', { p_maestro: m, p_viejo: nombre, p_nuevo: nuevo }));
        maestroEditando = null;
        await Promise.all([cargarMaestros(), m === 'tiendas' && esAdmin() ? cargarPerfiles() : null]);
        showAlert(`"${nombre}" ahora se llama "${guardado || nuevo}"`, 'success');
    });
}
const maestros = { tiendas: [], vendedores: [], metodos_pago: [], tipos: [], departamentos: [] };
let usuariosPorTienda = {};

// Vuelve a llenar un select conservando lo que estaba elegido
function repoblar(id, opts, placeholder) {
    const v = $(id).value;
    populateDropdown(id, opts, placeholder);
    if (v && v !== OPCION_CREAR) setSelectValue(id, v);
}

async function cargarMaestros() {
    // Si a la base le falta una tabla (esquema sin actualizar) la lista queda vacía y se avisa
    const faltantes = [];
    const [tiendas, vendedores, metodos_pago, tipos, departamentos] = await Promise.all(Object.keys(MAESTROS).map(t =>
        sb.from(t).select('*').order('orden').order('nombre').then(({ data, error }) => {
            if (error) { console.warn(t, error.message); faltantes.push(t); return []; }
            return data;
        })));
    await cargarReferencias();   // copia de los tipos: unidad e inventario
    { const { data } = await sb.from('esquemas_comision').select('*').order('orden'); esquemasComision = data || []; }
    { const { data } = await sb.from('vendedor_esquemas').select('*'); vendedorEsquemas = data || []; }
    { const { data } = await sb.from('planes_comision').select('*').order('desde'); planesComision = data || []; }
    { const { data } = await sb.from('tasas_preferenciales').select('*'); tasasPref = data || []; }
    { const { data } = await sb.from('plan_nuevas').select('*').order('desde'); planNuevas = (data || []).map(p => ({ ...p, vendedor: NUEVAS })); }
    // Usuarios vinculados a cada bodega (una bodega puede tener varios)
    const { data: usuarios } = await sb.from('perfiles').select('nombre,usuario,tienda,activo');
    usuariosPorTienda = {};
    (usuarios || []).filter(u => u.tienda && u.activo).forEach(u => (usuariosPorTienda[u.tienda] ??= []).push(u.nombre || u.usuario));
    if (faltantes.length) showAlert(`La base de datos no está actualizada (${faltantes.join(', ')}). Ejecute supabase/01_esquema.sql en el SQL Editor de Supabase.`, 'warning');
    Object.assign(maestros, { tiendas, vendedores, metodos_pago, tipos, departamentos });
    const todos = l => l.map(x => x.nombre);
    const activos = l => l.filter(x => x.activo !== false).map(x => x.nombre);

    // Filtros de consulta: todos. Formularios: solo activos.
    ['filterTienda', 'carBodega', 'repTienda', 'cuaTienda'].forEach(id => repoblar(id, todos(tiendas), 'Todas'));
    repoblar('tiendaSelect', activos(tiendas), 'Seleccione Tienda...');
    repoblar('cargaTienda', activos(tiendas), 'Seleccione Tienda...');
    repoblar('saldoInicialTienda', activos(tiendas), '(opcional)');
    repoblar('vendedorSelect', activos(vendedores), 'Seleccione Vendedor...');
    repoblar('saldoInicialVendedor', activos(vendedores), '(opcional)');
    repoblar('metodoPago', activos(metodos_pago), 'Seleccione...');
    dropdownData.tipos = activos(tipos);
    repoblar('filterTipo', todos(tipos), 'Todos');

    repoblar('refTipo', activos(tipos), '(sin tipo)');
    repoblar('newClientDepto', activos(departamentos), 'Seleccione...');
    repoblar('usrTienda', activos(tiendas), '(sin tienda)');
    aplicarTiendaUsuario();

    Object.keys(MAESTROS).forEach(renderMaestro);
    if ($('productos')?.classList.contains('active')) renderProductos();
}

// ---------------------------------------------------------------- inventario físico (solo administradores)
let ifConteo = null, ifPiezas = [], ifTeoricoActual = 0;
const IF_ESTADOS = { EN_CONTEO: ['En conteo', 'text-bg-primary'], CERRADO: ['Por aprobar', 'text-bg-warning'], APROBADO: ['Aprobado', 'text-bg-success'], ANULADO: ['Anulado', 'text-bg-secondary'] };
const ifBadge = e => `<span class="badge ${IF_ESTADOS[e]?.[1] || ''}">${IF_ESTADOS[e]?.[0] || esc(e)}</span>`;
const fmtGr = v => `${fmt(v)} g`;
const fmtFechaHora = t => t ? new Date(t).toLocaleString('es-GT', { timeZone: CFG.ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' }) : '';

function registrarInventarioFisico() {
    $('invfisico-tab').addEventListener('shown.bs.tab', () => { if ($('ifDetalleVista').classList.contains('d-none')) cargarInventariosFisicos(); else abrirInventarioFisico(ifConteo.id); });
    $('ifFiltroEstado').addEventListener('change', () => cargarInventariosFisicos());
    $('ifNuevoForm').addEventListener('submit', e => { e.preventDefault(); nuevoInventarioFisico(); });
    $('ifListaBody').addEventListener('click', e => { const b = e.target.closest('.if-abrir'); if (b) abrirInventarioFisico(Number(b.dataset.id)); });
    $('ifVolver').addEventListener('click', () => { $('ifDetalleVista').classList.add('d-none'); $('ifListaVista').classList.remove('d-none'); ifConteo = null; cargarInventariosFisicos(); });
    $('ifPiezaForm').addEventListener('submit', e => { e.preventDefault(); agregarPieza(); });
    $('ifPiezasBody').addEventListener('click', e => { const b = e.target.closest('.if-quitar'); if (b) quitarPieza(Number(b.dataset.id)); });
    $('ifObs').addEventListener('change', () => { if (ifConteo && ifConteo.estado !== 'APROBADO' && ifConteo.estado !== 'ANULADO')
        run(async () => { ok(await sb.from('inventarios_fisicos').update({ observaciones: $('ifObs').value.trim() || null }).eq('id', ifConteo.id)); ifConteo.observaciones = $('ifObs').value.trim(); }); });
    $('ifCerrar').addEventListener('click', cerrarInventarioFisico);
    $('ifReabrir').addEventListener('click', () => accionInventarioFisico('reabrir_inventario_fisico', '¿Reabrir el conteo para corregir piezas?\n\nSe borra el saldo del sistema guardado; se vuelve a tomar al cerrar.', 'Conteo reabierto'));
    $('ifAnular').addEventListener('click', () => accionInventarioFisico('anular_inventario_fisico', '¿Anular este inventario físico?\n\nNo se hace ningún ajuste.', 'Inventario físico anulado'));
    $('ifAprobar').addEventListener('click', aprobarInventarioFisico);
    $('ifPdf').addEventListener('click', () => run(pdfInventarioFisico));
}

function cargarInventariosFisicos() {
    run(async () => {
        if (!maestros.tiendas?.length) await cargarMaestros();
        const gramos = (maestros.tipos || []).filter(t => t.activo !== false && unidadDeTipo(t) === 'GRAMOS').map(t => t.nombre);
        const ant = { t: $('ifTienda').value, p: $('ifProducto').value };
        $('ifTienda').innerHTML = '<option value="">Seleccione bodega...</option>' + maestros.tiendas.filter(t => t.activo !== false)
            .map(t => `<option value="${esc(t.nombre)}">${esc(t.nombre)}</option>`).join('');
        $('ifProducto').innerHTML = gramos.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('') || '<option value="">(no hay productos en gramos)</option>';
        if (ant.t) $('ifTienda').value = ant.t;
        if (ant.p && gramos.includes(ant.p)) $('ifProducto').value = ant.p;
        if (!$('ifFecha').value) $('ifFecha').value = hoyISO();
        let qy = sb.from('inventarios_fisicos_lista').select('*').order('id', { ascending: false });
        if ($('ifFiltroEstado').value) qy = qy.eq('estado', $('ifFiltroEstado').value);
        const d = ok(await qy);
        $('ifListaBody').innerHTML = d.map(c => {
            const cerrado = c.estado === 'CERRADO' || c.estado === 'APROBADO';
            const fis = cerrado ? num(c.fisico) : num(c.gramos_actuales), dif = cerrado ? num(c.fisico) - num(c.teorico) : null;
            return `<tr><td class="fw-semibold">${c.id}</td><td>${fmtFecha(c.fecha)}</td><td>${esc(c.tienda)}</td><td>${esc(c.producto)}</td><td>${ifBadge(c.estado)}</td>
              <td class="num">${cerrado ? c.piezas : c.piezas_actuales}</td><td class="num">${fmtGr(fis)}</td><td class="num">${cerrado ? fmtGr(c.teorico) : '—'}</td>
              <td class="num ${dif === null ? '' : dif < -0.005 ? 'text-danger fw-semibold' : dif > 0.005 ? 'text-success fw-semibold' : ''}">${dif === null ? '—' : (dif > 0 ? '+' : '') + fmtGr(dif)}</td>
              <td><button type="button" class="btn btn-gold btn-sm if-abrir" data-id="${c.id}">${c.estado === 'EN_CONTEO' ? 'Continuar' : 'Ver'}</button></td></tr>`;
        }).join('') || '<tr><td colspan="10" class="text-muted">No hay inventarios físicos.</td></tr>';
    });
}

function nuevoInventarioFisico() {
    const tienda = $('ifTienda').value, producto = $('ifProducto').value;
    if (!tienda || !producto) { showAlert('Elija la bodega y el producto.', 'warning'); return; }
    run(async () => {
        const { data, error } = await sb.from('inventarios_fisicos').insert({ tienda, producto, fecha: $('ifFecha').value || hoyISO() }).select().single();
        if (error) throw new Error(/inventarios_fisicos_abierto|duplicate/.test(error.message)
            ? `Ya hay un inventario físico abierto o por aprobar de ${producto} en ${tienda}. Termínelo o anúlelo antes de iniciar otro.` : error.message);
        showAlert(`Inventario físico N° ${data.id} iniciado en ${tienda}`, 'success');
        await abrirInventarioFisico(data.id);
    });
}

function abrirInventarioFisico(id) {
    return run(async () => {
        const [c, piezas] = await Promise.all([
            sb.from('inventarios_fisicos_lista').select('*').eq('id', id).single().then(ok),
            fetchAll(() => sb.from('inventario_fisico_piezas').select('*').eq('conteo_id', id).order('id')),
        ]);
        ifConteo = c; ifPiezas = piezas;
        ifTeoricoActual = num(ok(await sb.rpc('saldo_teorico', { p_tienda: c.tienda, p_producto: c.producto })));
        $('ifListaVista').classList.add('d-none'); $('ifDetalleVista').classList.remove('d-none');
        renderInventarioFisico();
        if (c.estado === 'EN_CONTEO') $('ifPiezaGramos').focus();
    });
}

function renderInventarioFisico() {
    const c = ifConteo, abierto = c.estado === 'EN_CONTEO', cerrado = c.estado === 'CERRADO' || c.estado === 'APROBADO';
    const fisico = cerrado ? num(c.fisico) : ifPiezas.reduce((t, p) => t + num(p.gramos), 0);
    const teorico = cerrado ? num(c.teorico) : ifTeoricoActual, dif = fisico - teorico;
    $('ifTitulo').textContent = `Inventario físico N° ${c.id} · ${c.tienda} · ${c.producto}`;
    $('ifEstado').innerHTML = ifBadge(c.estado);
    $('ifInfo').innerHTML = [`Fecha del conteo ${fmtFecha(c.fecha)}`, c.creado_nombre && `iniciado por ${esc(c.creado_nombre)}`,
        c.cerrado_at && `cerrado ${fmtFechaHora(c.cerrado_at)}${c.cerrado_nombre ? ' por ' + esc(c.cerrado_nombre) : ''}`,
        c.aprobado_at && `aprobado ${fmtFechaHora(c.aprobado_at)}${c.aprobado_nombre ? ' por ' + esc(c.aprobado_nombre) : ''}`].filter(Boolean).join(' · ');
    const tarjeta = (t, v, sub, clase = '') => `<div class="col-6 col-lg-3"><div class="card h-100"><div class="card-body py-3">
        <div class="small text-muted">${t}</div><div class="fs-4 fw-semibold ${clase}">${v}</div><div class="small text-muted">${sub}</div></div></div></div>`;
    const tipoDif = Math.abs(dif) < 0.005 ? 'cuadra' : dif > 0 ? 'sobrante' : 'faltante';
    $('ifResumen').innerHTML = tarjeta('Inventario del sistema', fmtGr(teorico), cerrado ? 'guardado al cerrar el conteo' : 'saldo actual de la bodega')
        + tarjeta('Inventario físico', fmtGr(fisico), `${cerrado ? c.piezas : ifPiezas.length} pieza(s)`)
        + tarjeta('Diferencia', `${dif > 0.005 ? '+' : ''}${fmtGr(dif)}`, tipoDif, tipoDif === 'faltante' ? 'text-danger' : tipoDif === 'sobrante' ? 'text-success' : '')
        + tarjeta(c.estado === 'APROBADO' ? 'Ajuste aplicado' : 'Ajuste al aprobar', tipoDif === 'cuadra' ? 'Sin ajuste' : `${tipoDif === 'sobrante' ? 'Entrada' : 'Salida'} ${fmtGr(Math.abs(dif))}`,
            c.estado === 'APROBADO' ? 'ya registrado en el inventario' : 'solo cuando el administrador apruebe');
    $('ifCaptura').classList.toggle('d-none', !abierto);
    $('ifPiezasBody').innerHTML = ifPiezas.map((p, i) => `<tr><td class="num text-muted">${i + 1}</td><td>${esc(p.descripcion) || '<span class="text-muted">—</span>'}</td>
        <td class="num">${fmt(p.gramos)}</td><td class="text-end">${abierto ? `<button type="button" class="btn btn-outline-danger btn-sm if-quitar" data-id="${p.id}" title="Quitar pieza" aria-label="Quitar pieza ${i + 1}"><i class="bi bi-trash"></i></button>` : ''}</td></tr>`).join('')
        || '<tr><td colspan="4" class="text-muted">Todavía no hay piezas contadas.</td></tr>';
    $('ifPiezasTotal').textContent = `${ifPiezas.length} pieza(s) · ${fmtGr(ifPiezas.reduce((t, p) => t + num(p.gramos), 0))}`;
    $('ifObs').value = c.observaciones || '';
    $('ifObs').disabled = c.estado === 'APROBADO' || c.estado === 'ANULADO';
    $('ifCerrar').classList.toggle('d-none', !abierto);
    $('ifReabrir').classList.toggle('d-none', c.estado !== 'CERRADO');
    $('ifAprobar').classList.toggle('d-none', c.estado !== 'CERRADO');
    $('ifAnular').classList.toggle('d-none', !(abierto || c.estado === 'CERRADO'));
    $('ifPdf').classList.toggle('d-none', !cerrado);
}

function agregarPieza() {
    const gramos = Math.round(num($('ifPiezaGramos').value) * 100) / 100;
    if (!(gramos > 0)) { showAlert('Escriba el gramaje de la pieza (mayor que 0).', 'warning'); $('ifPiezaGramos').focus(); return; }
    run(async () => {
        const p = ok(await sb.from('inventario_fisico_piezas').insert({ conteo_id: ifConteo.id, descripcion: $('ifPiezaDesc').value.trim() || null, gramos }).select().single());
        ifPiezas.push(p);
        $('ifPiezaGramos').value = ''; $('ifPiezaDesc').value = '';
        renderInventarioFisico();
        const caja = $('ifPiezasBody').closest('.tabla-scroll'); caja.scrollTop = caja.scrollHeight;
        $('ifPiezaGramos').focus();
    });
}

function quitarPieza(id) {
    const i = ifPiezas.findIndex(p => p.id === id);
    if (i < 0 || !confirm(`¿Quitar la pieza ${i + 1} (${fmtGr(ifPiezas[i].gramos)})?`)) return;
    run(async () => {
        ok(await sb.from('inventario_fisico_piezas').delete().eq('id', id));
        ifPiezas.splice(i, 1);
        renderInventarioFisico();
    });
}

function cerrarInventarioFisico() {
    const fisico = ifPiezas.reduce((t, p) => t + num(p.gramos), 0);
    if (!confirm(`¿Cerrar el conteo con ${ifPiezas.length} pieza(s) y ${fmtGr(fisico)}?\n\nSe guarda el saldo del sistema de este momento para compararlo. Después podrá descargar el PDF y aprobar el ajuste.`)) return;
    run(async () => {
        ok(await sb.rpc('cerrar_inventario_fisico', { p_id: ifConteo.id }));
        showAlert('Conteo cerrado. Revise el PDF y apruebe para ajustar el inventario.', 'success');
        await abrirInventarioFisico(ifConteo.id);
    });
}

function accionInventarioFisico(fn, pregunta, aviso) {
    if (!confirm(pregunta)) return;
    run(async () => {
        ok(await sb.rpc(fn, { p_id: ifConteo.id }));
        showAlert(aviso, 'success');
        await abrirInventarioFisico(ifConteo.id);
    });
}

function aprobarInventarioFisico() {
    const c = ifConteo, dif = num(c.fisico) - num(c.teorico);
    const ajuste = Math.abs(dif) < 0.005 ? 'El conteo cuadra con el sistema: no se hace ajuste.'
        : `Se registrará una ${dif > 0 ? 'ENTRADA (sobrante)' : 'SALIDA (faltante)'} de ${fmtGr(Math.abs(dif))} en ${c.tienda}.`;
    const cambio = Math.abs(ifTeoricoActual - num(c.teorico)) > 0.005
        ? `\n\nOjo: desde el cierre el saldo del sistema cambió de ${fmtGr(c.teorico)} a ${fmtGr(ifTeoricoActual)} (ventas o movimientos posteriores). El ajuste usa la diferencia del momento del cierre.` : '';
    if (!confirm(`¿Aprobar el inventario físico N° ${c.id}?\n\nSistema: ${fmtGr(c.teorico)}\nFísico: ${fmtGr(c.fisico)}\n\n${ajuste}${cambio}`)) return;
    run(async () => {
        ok(await sb.rpc('aprobar_inventario_fisico', { p_id: c.id, p_observaciones: $('ifObs').value.trim() || null }));
        showAlert(`Inventario físico N° ${c.id} aprobado. ${Math.abs(dif) < 0.005 ? 'Sin ajuste.' : 'El inventario quedó ajustado al conteo.'}`, 'success');
        await abrirInventarioFisico(c.id);
    });
}

// ---- PDF del cierre (jsPDF se carga solo cuando se necesita)
function cargarScript(src) {
    return new Promise((res, rej) => {
        if (document.querySelector(`script[src="${src}"]`)) return res();
        const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar el generador de PDF. Revise la conexión.'));
        document.head.appendChild(s);
    });
}

async function imagenDataUrl(url) {
    try {
        const b = await (await fetch(url)).blob();
        return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => r(null); f.readAsDataURL(b); });
    } catch { return null; }
}

async function pdfInventarioFisico() {
    await cargarScript('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js');
    await cargarScript('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js');
    const c = ifConteo, dif = num(c.fisico) - num(c.teorico), cuadra = Math.abs(dif) < 0.005;
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'letter' });
    const W = doc.internal.pageSize.getWidth(), M = 15, oro = [176, 141, 87];
    const logo = await imagenDataUrl('img/ariga-logo.png');
    if (logo) { try { const pr = doc.getImageProperties(logo); doc.addImage(logo, 'PNG', M, 12, 18 * pr.width / pr.height, 18); } catch { /* sin logo */ } }
    doc.setFont('helvetica', 'bold').setFontSize(15).text('CIERRE DE INVENTARIO FÍSICO', W / 2, 20, { align: 'center' });
    doc.setFont('helvetica', 'normal').setFontSize(10).text('Joyería ARIGA', W / 2, 26, { align: 'center' });
    doc.setFont('helvetica', 'bold').setFontSize(12).text(`N° ${c.id}`, W - M, 20, { align: 'right' });
    doc.setFont('helvetica', 'normal').setFontSize(9).text(c.estado === 'APROBADO' ? 'APROBADO' : 'PENDIENTE DE APROBACIÓN', W - M, 26, { align: 'right' });
    doc.setDrawColor(...oro).setLineWidth(0.6).line(M, 33, W - M, 33);

    doc.autoTable({ startY: 37, theme: 'plain', styles: { fontSize: 9.5, cellPadding: 1.2 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 42 }, 2: { fontStyle: 'bold', cellWidth: 36 } },
        body: [['Bodega', c.tienda, 'Producto', c.producto],
               ['Fecha del conteo', fmtFecha(c.fecha), 'Iniciado por', c.creado_nombre || ''],
               ['Cierre del conteo', fmtFechaHora(c.cerrado_at), 'Cerrado por', c.cerrado_nombre || ''],
               ['Aprobación', c.aprobado_at ? fmtFechaHora(c.aprobado_at) : 'Pendiente', 'Aprobado por', c.aprobado_nombre || '']] });

    doc.autoTable({ startY: doc.lastAutoTable.finalY + 4, theme: 'grid', headStyles: { fillColor: oro, textColor: 255 }, styles: { fontSize: 10 },
        columnStyles: { 1: { halign: 'right', cellWidth: 45 } },
        head: [['Resumen', 'Gramos']],
        body: [['Inventario del sistema (al cerrar el conteo)', fmtGr(c.teorico)],
               [`Inventario físico contado (${c.piezas} pieza${c.piezas === 1 ? '' : 's'})`, fmtGr(c.fisico)],
               [{ content: `Diferencia (${cuadra ? 'cuadra' : dif > 0 ? 'sobrante' : 'faltante'})`, styles: { fontStyle: 'bold' } },
                { content: `${dif > 0.005 ? '+' : ''}${fmtGr(dif)}`, styles: { fontStyle: 'bold', textColor: cuadra ? 0 : dif > 0 ? [25, 135, 84] : [220, 53, 69] } }],
               [c.estado === 'APROBADO' ? 'Ajuste aplicado al inventario' : 'Ajuste que se aplicará al aprobar',
                cuadra ? 'Sin ajuste' : `${dif > 0 ? 'Entrada' : 'Salida'} ${fmtGr(Math.abs(dif))}`]] });

    doc.setFont('helvetica', 'bold').setFontSize(11).text('Detalle de piezas contadas', M, doc.lastAutoTable.finalY + 9);
    doc.autoTable({ startY: doc.lastAutoTable.finalY + 12, theme: 'striped', headStyles: { fillColor: oro, textColor: 255 }, styles: { fontSize: 9 },
        columnStyles: { 0: { halign: 'right', cellWidth: 15 }, 2: { halign: 'right', cellWidth: 35 } },
        head: [['#', 'Descripción', 'Gramos']],
        body: ifPiezas.length ? ifPiezas.map((p, i) => [i + 1, p.descripcion || '', fmt(p.gramos)]) : [['', 'Sin piezas contadas', '']],
        foot: [['', `Total ${ifPiezas.length} pieza(s)`, fmt(ifPiezas.reduce((t, p) => t + num(p.gramos), 0))]],
        footStyles: { fillColor: [240, 240, 240], textColor: 0, fontStyle: 'bold', halign: 'right' } });

    let y = doc.lastAutoTable.finalY + 8;
    const H = doc.internal.pageSize.getHeight();
    if (c.observaciones) {
        const lineas = doc.setFont('helvetica', 'normal').setFontSize(9.5).splitTextToSize(`Observaciones: ${c.observaciones}`, W - 2 * M);
        if (y + lineas.length * 5 > H - 45) { doc.addPage(); y = 20; }
        doc.text(lineas, M, y); y += lineas.length * 5 + 4;
    }
    if (y > H - 45) { doc.addPage(); y = 30; }
    y = Math.max(y + 20, H - 40);
    const col = (W - 2 * M - 20) / 2;
    doc.setDrawColor(0).setLineWidth(0.3).line(M, y, M + col, y).line(W - M - col, y, W - M, y);
    doc.setFont('helvetica', 'normal').setFontSize(9)
       .text(['Responsable del conteo', c.creado_nombre || ''], M + col / 2, y + 5, { align: 'center' })
       .text(['Aprobado por (Administrador)', c.aprobado_nombre || ''], W - M - col / 2, y + 5, { align: 'center' });
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
        doc.setPage(i).setFontSize(8).setTextColor(120)
           .text(`Generado el ${fmtFechaHora(new Date())}`, M, H - 8)
           .text(`Página ${i} de ${n}`, W - M, H - 8, { align: 'right' }).setTextColor(0);
    }
    doc.save(`Inventario_fisico_${c.id}_${String(c.tienda).replace(/[^\w]+/g, '_')}_${String(c.fecha).slice(0, 10)}.pdf`);
}

// ---------------------------------------------------------------- módulo de productos (configuración)
let productosSaldo = [];
const CATEGORIA_PRODUCTO = { GRAMOS: ['Oro · gramos', 'text-bg-warning'], UNIDADES: ['Producto · unidades', 'text-bg-secondary'], SIN: ['Servicio', 'text-bg-info'] };

function registrarProductos() {
    $('productos-tab').addEventListener('shown.bs.tab', cargarProductos);
    $('prodBuscar').addEventListener('input', renderProductos);
    ['prodCategoria', 'prodEstado'].forEach(id => $(id).addEventListener('change', renderProductos));
    $('prodExcel').addEventListener('click', exportarProductos);
    $('prodBody').addEventListener('change', e => {
        if (e.target.classList.contains('maestro-unidad')) cambiarUnidadTipo(e.target);
        else if (e.target.classList.contains('maestro-activo')) cambiarActivoMaestro(e.target);
    });
}

function cargarProductos() {
    run(async () => {
        const [, inv] = await Promise.all([cargarMaestros(), sb.from('inventario').select('producto,tienda,saldo').then(ok)]);
        productosSaldo = inv;
        renderProductos();
    });
}

function filasProductos() {
    return (maestros.tipos || []).map(x => {
        const cat = unidadDeTipo(x);
        const inv = productosSaldo.filter(i => norm(i.producto) === norm(x.nombre));
        return { nombre: x.nombre, cat, unidad: cat === 'SIN' ? '—' : (x.unidad || 'GRAMOS'), inventario: cat !== 'SIN', promedio: cat === 'GRAMOS',
                 saldo: cat === 'SIN' ? null : inv.reduce((t, i) => t + num(i.saldo), 0),
                 tiendas: cat === 'SIN' ? null : inv.filter(i => Math.abs(num(i.saldo)) > 0.005).length, activo: x.activo !== false };
    });
}

function renderProductos() {
    const q = norm($('prodBuscar').value), c = $('prodCategoria').value, est = $('prodEstado').value, admin = esAdmin();
    const todas = filasProductos();
    const n = f => todas.filter(f).length;
    const tarjeta = (titulo, valor, sub, icono) => `<div class="col-6 col-lg-3"><div class="card h-100"><div class="card-body py-3">
        <div class="small text-muted"><i class="bi bi-${icono} me-1"></i>${titulo}</div><div class="fs-4 fw-semibold">${valor}</div><div class="small text-muted">${sub}</div></div></div></div>`;
    $('prodResumen').innerHTML = tarjeta('Productos y servicios', n(() => true), `${n(p => !p.activo)} inactivo(s)`, 'gem')
        + tarjeta('Oro · gramos', n(p => p.cat === 'GRAMOS'), 'inventario y promedio por gramo', 'coin')
        + tarjeta('Productos por unidades', n(p => p.cat === 'UNIDADES'), 'descuentan inventario', 'box-seam')
        + tarjeta('Servicios', n(p => p.cat === 'SIN'), 'sin inventario ni promedio', 'tools');
    const lista = todas.filter(p => (!q || norm(p.nombre).includes(q)) && (!c || p.cat === c) && (!est || (est === 'activo') === p.activo));
    const si = v => v ? '<i class="bi bi-check-circle-fill text-success" title="Sí"></i>' : '<i class="bi bi-dash-circle text-muted" title="No"></i>';
    $('prodBody').innerHTML = lista.map(p => {
        const nombre = esc(p.nombre), [txt, clase] = CATEGORIA_PRODUCTO[p.cat];
        return `<tr class="${p.activo ? '' : 'text-muted'}">
          <td class="fw-semibold">${nombre}</td>
          <td>${admin ? `<select class="form-select form-select-sm maestro-unidad" data-nombre="${nombre}" aria-label="Categoría de ${nombre}">
                ${OPCIONES_UNIDAD.map(([v, t]) => `<option value="${v}" ${p.cat === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`
              : `<span class="badge ${clase}">${txt}</span>`}</td>
          <td>${p.unidad === '—' ? '—' : p.unidad.charAt(0) + p.unidad.slice(1).toLowerCase()}</td>
          <td class="text-center">${si(p.inventario)}</td><td class="text-center">${si(p.promedio)}</td>
          <td class="num">${p.saldo === null ? '—' : p.cat === 'GRAMOS' ? fmtG(p.saldo) : fmt(p.saldo)}</td>
          <td class="num">${p.tiendas === null ? '—' : p.tiendas}</td>
          <td class="text-center">${admin ? `<div class="form-check form-switch d-inline-block m-0"><input class="form-check-input maestro-activo" type="checkbox" role="switch" data-maestro="tipos" data-nombre="${nombre}" ${p.activo ? 'checked' : ''} aria-label="Activo ${nombre}"></div>`
              : (p.activo ? 'Sí' : 'No')}</td></tr>`;
    }).join('') || `<tr><td colspan="8" class="text-muted">${todas.length ? 'Sin coincidencias' : 'No hay productos creados.'}</td></tr>`;
    $('prodCuenta').textContent = `${lista.length} de ${todas.length}`;
}

function exportarProductos() {
    const filas = filasProductos().map(p => ({ Producto: p.nombre, 'Categoría': CATEGORIA_PRODUCTO[p.cat][0], Unidad: p.unidad,
        'Descuenta inventario': p.inventario ? 'Sí' : 'No', 'Cuenta en promedio por gramo': p.promedio ? 'Sí' : 'No',
        'Saldo en inventario': p.saldo ?? '', 'Tiendas con saldo': p.tiendas ?? '', Activo: p.activo ? 'Sí' : 'No' }));
    const ws = XLSX.utils.json_to_sheet(filas), wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Productos');
    XLSX.writeFile(wb, `productos_${hoyISO()}.xlsx`);
}

const normalizarNombre = v => v.trim().toUpperCase().replace(/\s+/g, ' ');

// Inserta en un maestro y recarga las listas. Devuelve el nombre guardado.
// Si ya existe activo y permitirExistente, devuelve el existente.
async function insertarMaestro(m, nombre, clase, permitirExistente = false) {
    const existente = maestros[m].find(x => norm(x.nombre) === norm(nombre));
    if (existente && existente.activo !== false && permitirExistente) return existente.nombre;
    if (existente) throw new Error(`"${existente.nombre}" ya existe${existente.activo === false ? ' (está inactivo: actívelo en Maestros)' : ''}.`);
    const orden = Math.max(0, ...maestros[m].map(x => x.orden || 0)) + 1;
    ok(await sb.from(m).insert({ nombre, orden, activo: true, ...(m === 'tiendas' ? { clase } : m === 'tipos' ? datosUnidad(clase) : {}) }));
    await cargarMaestros();
    return nombre;
}

function agregarMaestro(m, input, clase) {
    const nombre = normalizarNombre(input.value);
    if (!nombre) return;
    run(async () => {
        await insertarMaestro(m, nombre, clase);
        input.value = '';
        showAlert(`"${nombre}" agregado${m === 'tiendas' ? ` como ${clase === 'BODEGA' ? 'bodega' : 'tienda'}` : ` a ${MAESTROS[m].grupo}`}`, 'success');
        if (m === 'tipos') input.focus();
    });
}

// ---------------------------------------------------------------- "+ Crear nuevo…" desde cualquier lista
let crearModal, crearDestino = null;

function abrirCrear(m, destino) {
    if (m === 'productos') { abrirModalReferencia(null, destino); return; }
    crearDestino = { m, destino };
    $('crearForm').reset();
    $('crearTitulo').textContent = MAESTROS[m].nuevo;
    $('crearClaseGrupo').classList.toggle('d-none', m !== 'tiendas');
    $('crearUnidadGrupo').classList.toggle('d-none', m !== 'tipos');
    crearModal.show();
}

function guardarCrear(e) {
    e.preventDefault();
    const { m, destino } = crearDestino;
    const nombre = normalizarNombre($('crearNombre').value);
    if (!nombre) return;
    const clase = m === 'tipos' ? $('crearUnidad').value : $('crearClase').value;
    run(async () => {
        const yaExistia = maestros[m].some(x => norm(x.nombre) === norm(nombre) && x.activo !== false);
        const guardado = await insertarMaestro(m, nombre, clase, true);
        crearModal.hide();
        seleccionarCreado(destino, guardado);
        showAlert(yaExistia ? `"${guardado}" ya existía; quedó seleccionado` : `"${guardado}" creado y seleccionado`, 'success');
    });
}

// Deja seleccionado lo recién creado y avisa a la lista (dispara sus efectos)
function seleccionarCreado(destino, valor) {
    if (!destino) return;
    setSelectValue(destino, valor);
    destino.dispatchEvent(new Event('change', { bubbles: true }));
}

function cambiarActivoMaestro(chk) {
    const { maestro: m, nombre } = chk.dataset;
    run(async () => {
        try {
            ok(await sb.from(m).update({ activo: chk.checked }).eq('nombre', nombre));
        } catch (err) {
            chk.checked = !chk.checked;  // revierte el interruptor si falló
            throw err;
        }
        await cargarMaestros();
        showAlert(`"${nombre}" ${chk.checked ? 'activado' : 'desactivado'}`, 'success');
    });
}

function eliminarMaestro(m, nombre) {
    run(async () => {
        // Revisa todos los registros del sistema, no solo los visibles para el usuario
        if (ok(await sb.rpc('maestro_en_uso', { p_maestro: m, p_nombre: nombre }))) {
            showAlert(`"${nombre}" está en uso (ventas, pagos, clientes, inventario o usuarios) y no se puede eliminar. Desactívelo para que no aparezca en los formularios.`, 'warning');
            return;
        }
        if (!confirm(`¿Eliminar "${nombre}"?`)) return;
        ok(await sb.from(m).delete().eq('nombre', nombre));
        await cargarMaestros();
        showAlert(`"${nombre}" eliminado`, 'success');
    });
}

function cambiarUnidadTipo(sel) {
    const nombre = sel.dataset.nombre;
    const antes = unidadDeTipo(maestros.tipos.find(x => x.nombre === nombre) || {});
    // Reclasificar entre producto y servicio cambia cómo afecta el inventario: se confirma
    if ((sel.value === 'SIN') !== (antes === 'SIN')) {
        const aServicio = sel.value === 'SIN';
        const msg = aServicio
            ? `¿Reclasificar "${nombre}" como SERVICIO?\n\nDesde ahora se vende sin descontar inventario, deja de aparecer en saldos, cargas y traslados, y no cuenta en las ventas en gramos.`
            : `¿Reclasificar "${nombre}" como PRODUCTO con inventario?\n\nSus ventas descontarán inventario y aparecerá en saldos, cargas y traslados (cargue su inventario inicial).`;
        if (!confirm(msg)) { sel.value = antes; return; }
    }
    run(async () => {
        try {
            ok(await sb.from('tipos').update(datosUnidad(sel.value)).eq('nombre', sel.dataset.nombre));
        } catch (err) {
            sel.value = antes;
            throw err;
        }
        await cargarMaestros();
        showAlert(sel.value === 'SIN' ? `"${sel.dataset.nombre}" ahora es un servicio: se vende sin descontar inventario`
            : `"${sel.dataset.nombre}": ${OPCIONES_UNIDAD.find(o => o[0] === sel.value)[1].toLowerCase()}`, 'success');
    });
}

function cambiarClaseTienda(sel) {
    run(async () => {
        const antes = maestros.tiendas.find(x => x.nombre === sel.dataset.nombre)?.clase;
        try {
            ok(await sb.from('tiendas').update({ clase: sel.value }).eq('nombre', sel.dataset.nombre));
        } catch (err) {
            sel.value = antes;
            throw err;
        }
        await cargarMaestros();
        showAlert(`"${sel.dataset.nombre}" ahora es ${sel.value === 'BODEGA' ? 'bodega' : 'tienda'}`, 'success');
    });
}

// ---------------------------------------------------------------- inteligencia comercial
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const etiquetaMes = ym => { const [y, m] = ym.split('-'); return `${MESES[Number(m) - 1]} ${y.slice(2)}`; };
const fmtG = v => num(v).toLocaleString('es-GT', { maximumFractionDigits: 2 }) + ' g';
let indicadores = null;

// Desde / hasta del periodo elegido para el precio promedio
function rangoPeriodo() {
    const hoy = hoyISO(), [y, m] = hoy.split('-').map(Number);
    const hace = meses => { const d = new Date(Date.UTC(y, m - 1 - meses, 1)); return d.toISOString().slice(0, 10); };
    switch ($('intPeriodo').value) {
        case 'mes': return [hace(0), hoy];
        case 'mesant': return [hace(1), new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10)];
        case '3m': return [hace(2), hoy];
        case '12m': return [hace(11), hoy];
        case 'anio': return [`${y}-01-01`, hoy];
        case 'rango': return [$('intDesde').value || null, $('intHasta').value || null];
        default: return [null, null];
    }
}

let bodegaInteligenciaLista = false;
function loadInteligencia() {
    run(async () => {
        const [desde, hasta] = rangoPeriodo();
        // Vendedor: todo el tablero, pero solo con sus datos (su bodega, sus clientes, sus ventas)
        const mio = soloMio();
        $('intMio').classList.toggle('d-none', !mio);
        $('kpiAbonosCard').classList.toggle('d-none', mio);   // su "Cobrado" ya está arriba
        $('intBodega').disabled = mio && !!perfil?.tienda;
        const pMio = mio ? sb.rpc('mi_resumen', { p_desde: desde, p_hasta: hasta }).then(r => r.error ? null : r.data) : null;
        if (!bodegaInteligenciaLista) {   // la primera vez, el vendedor ve su bodega
            bodegaInteligenciaLista = true;
            repoblar('intBodega', maestros.tiendas.map(t => t.nombre), 'Todas las bodegas');
            if (!esAdmin() && perfil?.tienda) setSelectValue('intBodega', perfil.tienda);
        }
        // Filtro de personas: con bodega elegida, solo su jerarquía (cada una con su superior)
        if (veEquipo()) {
            if (!perfiles.length) await cargarPerfiles();
            poblarIntVendedor();
        }
        // Organigrama de la bodega elegida
        const verOrg = veEquipo() && !!$('intBodega').value;
        $('intOrg').classList.toggle('d-none', !verOrg);
        if (verOrg) { $('intOrgBodega').textContent = $('intBodega').value; renderOrganigrama($('intOrgArbol'), $('intBodega').value, 'periodo'); }
        const sel = veEquipo() ? $('intVendedor').value : '';
        const equipo = sel.startsWith('eq:') ? sel.slice(3) : null;
        intEquipo = equipo ? equipoPorId(equipo) : null;
        const vendedor = equipo ? '' : veEquipo() ? sel : (perfil?.id || '');
        const tienda = $('intBodega').value || null;
        const alcance = { ...(vendedor ? { p_vendedor: vendedor } : {}), ...(equipo ? { p_equipo: equipo } : {}) };
        const pCxc = cargarCuentasPorCobrar();
        const pMapa = sb.rpc('ventas_por_departamento', { p_desde: desde, p_hasta: hasta, p_tienda: tienda, ...alcance }).then(r => { ventasDepto = r.error ? [] : r.data; });
        const pRank = cargarTop(hasta);
        [indicadores, abonosInt, resumenInt] = await Promise.all([
            sb.rpc('indicadores_comerciales', { p_desde: desde, p_hasta: hasta, p_tienda: tienda, ...alcance }).then(ok),
            mio ? null : sb.rpc('abonos_periodo', { p_desde: desde, p_hasta: hasta, p_tienda: tienda, ...alcance }).then(r => r.error ? null : r.data),
            esAdmin() ? sb.rpc('resumen_admin', { p_desde: desde, p_hasta: hasta, p_tienda: tienda }).then(r => r.error ? null : r.data) : null,
        ]);
        renderInteligencia();
        renderResumenAdmin();
        renderMetas();
        const datosMio = mio ? await pMio : null;
        if (mio) renderMiResumen(datosMio);
        renderTasaInt(datosMio);
        await pRank;
        await pCxc;
        await pMapa;
        $('mapaAlcance').textContent = textoPeriodoInt();
        renderMapa();
    });
}

// ---- Abonos recibidos y resumen del administrador (vendedores, cuadre de inventario, arqueo de cajas)
let abonosInt = null, resumenInt = null;
const textoPeriodoInt = () => {
    const [d, h] = rangoPeriodo();
    return d || h ? `· ${d ? fmtFecha(d) : 'inicio'} al ${fmtFecha(h || hoyISO())}` : '· todo el historial';
};

function renderResumenAdmin() {
    const fila = (a, b) => `<div class="fila"><span>${a}</span><b>${b}</b></div>`;
    const a = abonosInt;
    $('kpiAbonosPeriodo').textContent = textoPeriodoInt().replace('· ', '(') + ')';
    $('kpiAbonos').textContent = a ? fmtQ(a.total) : '—';
    $('kpiAbonosSub').innerHTML = a ? fila('Pagos recibidos', `${a.pagos} · ${a.clientes} cliente(s)`)
        + (a.por_metodo || []).map(m => fila(esc(m.metodo), fmtQ(m.valor))).join('')
        + (num(a.contado) ? fila('Ventas de contado (aparte)', fmtQ(a.contado)) : '')
        : '<span class="small text-muted">Ejecute el script 32 en Supabase para ver los abonos.</span>';

    const r = resumenInt;
    if (!esAdmin()) return;
    if (!r) { $('intVendBody').innerHTML = '<tr><td colspan="9" class="text-muted">Ejecute el script 32 en Supabase para ver el resumen.</td></tr>'; return; }
    const per = `· ${fmtFecha(r.desde)} al ${fmtFecha(r.hasta)}`;
    ['intAdminPeriodo', 'intInvPeriodo', 'intCajaPeriodo'].forEach(id => $(id).textContent = per);
    const suma = (l, k) => l.reduce((t, x) => t + num(x[k]), 0);
    const neg = v => num(v) < -0.005 ? 'saldo-negativo' : '';

    const v = (r.vendedores || []).filter(x => !intEquipo || intEquipo.nombres.has(String(x.vendedor).toUpperCase().trim()));
    $('intVendBody').innerHTML = v.map(x => `<tr><td class="fw-semibold">${esc(x.vendedor)}${x.esquema ? `<div class="small text-muted">${esc(x.esquema)}</div>` : ''}</td>
        <td class="num">${fmtQ(x.ventas_q)}</td><td class="num">${fmtG(x.ventas_gr)}</td><td class="num">${fmtQ(x.cobrado)}</td>
        <td class="num">${num(x.contado) ? fmtQ(x.contado) : '—'}</td><td class="num fw-semibold">${fmtQ(x.comision)}</td>
        <td class="num">${num(x.meta) ? fmtQ(x.meta) : '—'}</td><td class="num">${x.cumplimiento === null || x.cumplimiento === undefined ? '—' : fmtPct(x.cumplimiento)}</td>
        <td class="num ${neg(x.caja)}">${x.caja === null || x.caja === undefined ? '—' : fmtQ(x.caja)}</td></tr>`).join('')
        || '<tr><td colspan="9" class="text-muted">Sin ventas ni cobros en el periodo.</td></tr>';
    $('intVendFoot').innerHTML = v.length ? `<tr><td>Total</td><td class="num">${fmtQ(suma(v, 'ventas_q'))}</td><td class="num">${fmtG(suma(v, 'ventas_gr'))}</td>
        <td class="num">${fmtQ(suma(v, 'cobrado'))}</td><td class="num">${fmtQ(suma(v, 'contado'))}</td><td class="num">${fmtQ(suma(v, 'comision'))}</td>
        <td class="num">${fmtQ(suma(v, 'meta'))}</td><td></td><td class="num">${fmtQ(suma(v, 'caja'))}</td></tr>` : '';

    const inv = r.inventario || [];
    const varios = new Set(inv.map(x => x.producto)).size > 1;
    const c = x => `<td class="num ${neg(x)}">${fmt(x)}</td>`;
    $('intInvBody').innerHTML = inv.map(x => `<tr><td class="fw-semibold">${esc(x.tienda)}${varios ? ` <span class="small text-muted">${esc(x.producto)}</span>` : ''}</td>
        ${c(x.inicial)}${c(x.ingresos)}${c(x.traslados_recibidos)}${c(x.traslados_enviados)}${c(x.ventas)}${c(x.otras_salidas)}
        <td class="num fw-semibold ${neg(x.final)}">${fmtG(x.final)}</td></tr>`).join('')
        || '<tr><td colspan="8" class="text-muted">No hay inventario en gramos.</td></tr>';
    $('intInvFoot').innerHTML = inv.length ? `<tr><td>Total general</td>${['inicial', 'ingresos', 'traslados_recibidos', 'traslados_enviados', 'ventas', 'otras_salidas'].map(k => c(suma(inv, k))).join('')}
        <td class="num ${neg(suma(inv, 'final'))}">${fmtG(suma(inv, 'final'))}</td></tr>` : '';

    const cj = (r.cajas || []).filter(x => !intEquipo || intEquipo.ids.has(x.usuario_id));
    $('intCajaBody').innerHTML = cj.map(x => `<tr><td class="fw-semibold">${esc(x.usuario)}</td><td>${esc(x.tienda)}</td>
        <td>${x.ultimo_cuadre ? fmtFecha(x.ultimo_cuadre) : '<span class="text-muted">Nunca</span>'}</td>
        <td class="num">${fmtQ(x.entradas)}</td><td class="num">${fmtQ(x.salidas)}</td><td class="num fw-semibold ${neg(x.saldo)}">${fmtQ(x.saldo)}</td></tr>`).join('')
        || '<tr><td colspan="6" class="text-muted">Sin movimientos de caja.</td></tr>';
    $('intCajaFoot').innerHTML = cj.length ? `<tr><td colspan="3">Total</td><td class="num">${fmtQ(suma(cj, 'entradas'))}</td><td class="num">${fmtQ(suma(cj, 'salidas'))}</td>
        <td class="num">${fmtQ(suma(cj, 'saldo'))}</td></tr>` : '';
}

function exportarResumenVendedores() {
    if (!resumenInt) return;
    exportarExcel('Vendedores', 'Vendedores', (resumenInt.vendedores || []).map(x => ({
        'Vendedor': x.vendedor, 'Esquema': x.esquema, 'Ventas Q': num(x.ventas_q), 'Gramos vendidos': num(x.ventas_gr),
        'Cobrado (abonos)': num(x.cobrado), 'Ventas de contado': num(x.contado), 'Comisión': num(x.comision), 'Meta': num(x.meta),
        'Cumplimiento %': x.cumplimiento === null ? null : num(x.cumplimiento), 'Efectivo en caja': x.caja === null ? null : num(x.caja),
        'Desde': aFecha(resumenInt.desde), 'Hasta': aFecha(resumenInt.hasta) })));
}

function exportarCuadreInventario() {
    if (!resumenInt) return;
    exportarExcel('Cuadre_inventario', 'Inventario', (resumenInt.inventario || []).map(x => ({
        'Bodega': x.tienda, 'Producto': x.producto, 'Inventario inicial': num(x.inicial), 'Ingresos': num(x.ingresos),
        'Traslados recibidos': num(x.traslados_recibidos), 'Traslados enviados': num(x.traslados_enviados), 'Ventas': num(x.ventas),
        'Otras salidas': num(x.otras_salidas), 'Inventario final': num(x.final), 'Desde': aFecha(resumenInt.desde), 'Hasta': aFecha(resumenInt.hasta) })));
}

// ---- Vista del vendedor: solo lo vendido, cobrado y su comisión
const soloMio = () => !veEquipo();

function renderMiResumen(r) {
    const fila = (a, b) => `<div class="fila"><span>${a}</span><b>${b}</b></div>`;
    const sin = !r || !r.vendedor;
    $('mioSinVinculo').classList.toggle('d-none', !sin);
    $('mioTitulo').textContent = sin ? '' : `Vendedor: ${r.vendedor} · del ${fmtFecha(r.desde)} al ${fmtFecha(r.hasta)}`;
    if (sin) { ['mioVendido', 'mioCobrado', 'mioComision'].forEach(id => $(id).textContent = '—'); ['mioVendidoSub', 'mioCobradoSub', 'mioComisionSub', 'mioDetalleBody'].forEach(id => $(id).innerHTML = ''); return; }
    $('mioVendido').textContent = fmtQ(r.ventas_q);
    $('mioVendidoSub').innerHTML = fila('Gramos vendidos', fmtG(r.ventas_gr)) + (r.precio_gramo != null ? fila('Precio promedio del gramo', `${fmtQ(r.precio_gramo)}/g`) : '') + fila('Pedidos', r.pedidos) + fila('Clientes', r.clientes);
    $('mioCobrado').textContent = fmtQ(r.cobrado);
    $('mioCobradoSub').innerHTML = fila('Pagos recibidos', r.pagos) + (r.cobro_por_metodo || []).map(m => fila(esc(m.metodo), fmtQ(m.valor))).join('')
        + (num(r.contado) ? fila('Ventas de contado (aparte)', fmtQ(r.contado)) : '');
    $('mioComision').textContent = fmtQ(r.comision);
    const cumpl = r.cumplimiento === null || r.cumplimiento === undefined ? null : num(r.cumplimiento);
    $('mioComisionSub').innerHTML = (num(r.meta) ? fila('Meta', fmtQ(r.meta)) : fila('Meta', 'sin meta'))
        + (cumpl !== null ? fila('Cumplimiento', fmtPct(cumpl))
            + `<div class="progress mt-1" style="height: 6px" role="progressbar" aria-label="Cumplimiento de meta" aria-valuenow="${Math.round(cumpl)}" aria-valuemin="0" aria-valuemax="100">
                 <div class="progress-bar ${cumpl >= 100 ? 'bg-success' : 'bg-warning'}" style="width: ${Math.min(100, cumpl)}%"></div></div>` : '')
        + (!(r.detalle_comision || []).length ? '<div class="small text-muted mt-1">No tiene esquema ni % de comisión configurado.</div>' : '');
    $('mioDetalleBody').innerHTML = (r.detalle_comision || []).map(x => `<tr><td>${nombreMes(String(x.mes).slice(0, 10))}</td><td>${esc(x.esquema)}</td>
        <td class="num">${fmtQ(x.ventas_q)}</td><td class="num">${!num(x.meta) ? '—' : fmtQ(x.meta)}</td>
        <td class="num">${x.precio != null ? `desde ${fmtQ(x.precio)}/g` : x.cumplimiento === null ? '—' : fmtPct(x.cumplimiento)}</td><td class="num">${x.pct === null ? '—' : fmtPct(x.pct)}</td>
        <td class="num fw-semibold">${fmtQ(x.comision)}</td></tr>`).join('')
        || '<tr><td colspan="7" class="text-muted">Sin comisión en el periodo.</td></tr>';
    const det = r.detalle_comision || [];
    $('mioDetalleFoot').innerHTML = det.length > 1 ? `<tr><td colspan="2">Gran total</td><td class="num">${fmtQ(det.reduce((s, x) => s + num(x.ventas_q), 0))}</td><td colspan="3"></td><td class="num">${fmtQ(det.reduce((s, x) => s + num(x.comision), 0))}</td></tr>` : '';
}

// ---- Cuentas por cobrar: saldo pendiente por cliente y por antigüedad
let cxcFilas = [];
async function cargarCuentasPorCobrar() {
    const env = await fetchAll(() => sb.from('cartera_detalle').select('cliente_id,cliente,envio,fecha_venta,tienda,vendedor,cartera').gt('cartera', 0.005));
    const bodega = $('intBodega').value;
    const vend = veEquipo() && $('intVendedor').value && !intEquipo ? perfiles.find(p => p.id === $('intVendedor').value) : null;
    const nomVend = vend ? norm(vend.nombre || vend.usuario) : null;
    const duenos = intEquipo?.duenos || null;
    const hoy = new Date(hoyISO() + 'T00:00:00');
    const porCliente = {};
    env.filter(e => (!bodega || norm(e.tienda) === norm(bodega)) && (!nomVend || norm(e.vendedor) === nomVend) && (!duenos || duenos.has(norm(e.vendedor)))).forEach(e => {
        const k = e.cliente_id ?? `s/c ${e.cliente}`;
        const c = porCliente[k] ??= { cliente_id: e.cliente_id, cliente: e.cliente, vendedor: e.vendedor, envios: 0, saldo: 0, antigua: null, edades: [0, 0, 0, 0] };
        const dias = e.fecha_venta ? Math.max(0, Math.round((hoy - new Date(String(e.fecha_venta).slice(0, 10) + 'T00:00:00')) / 86400000)) : 0;
        c.envios++; c.saldo += num(e.cartera);
        c.edades[dias <= 30 ? 0 : dias <= 60 ? 1 : dias <= 90 ? 2 : 3] += num(e.cartera);
        if (e.fecha_venta && (!c.antigua || e.fecha_venta < c.antigua)) c.antigua = String(e.fecha_venta).slice(0, 10);
    });
    cxcFilas = Object.values(porCliente).map(c => ({ ...c, dias: c.antigua ? Math.round((hoy - new Date(c.antigua + 'T00:00:00')) / 86400000) : null }))
        .sort((a, b) => b.saldo - a.saldo);
    renderCuentasPorCobrar();
}

function renderCuentasPorCobrar() {
    const total = cxcFilas.reduce((t, c) => t + c.saldo, 0);
    const edad = i => cxcFilas.reduce((t, c) => t + c.edades[i], 0);
    const rotulos = ['0 a 30 días', '31 a 60 días', '61 a 90 días', 'Más de 90 días'];
    const colores = ['', '', 'text-warning', 'text-danger'];
    $('cxcAlcance').textContent = `· ${cxcFilas.length} cliente(s) · ${fmtQ(total)}`;
    $('cxcEdades').innerHTML = rotulos.map((r, i) => `<div class="col-6 col-md-3"><div class="border rounded p-2 h-100">
        <div class="small text-muted">${r}</div><div class="fw-semibold ${colores[i]}">${fmtQ(edad(i))}</div>
        <div class="small text-muted">${total > 0 ? fmtPct(edad(i) / total * 100) : '—'}</div></div></div>`).join('');
    const conVend = veEquipo();
    $('cxcHead').innerHTML = `<tr><th class="num">Código</th><th>Cliente</th>${conVend ? '<th>Vendedor</th>' : ''}<th class="num">Envíos pendientes</th>
        <th>Venta más antigua</th><th class="num">Días</th><th class="num">Saldo</th></tr>`;
    $('cxcBody').innerHTML = cxcFilas.map(c => `<tr><td class="num">${c.cliente_id ? esc(cod(c.cliente_id)) : '—'}</td><td class="fw-semibold">${esc(c.cliente)}</td>
        ${conVend ? `<td class="small">${esc(c.vendedor)}</td>` : ''}<td class="num">${c.envios}</td><td>${fmtFecha(c.antigua)}</td>
        <td class="num ${c.dias > 90 ? 'text-danger fw-semibold' : c.dias > 60 ? 'text-warning' : ''}">${c.dias ?? '—'}</td>
        <td class="num fw-semibold">${fmtQ(c.saldo)}</td></tr>`).join('')
        || `<tr><td colspan="${conVend ? 7 : 6}" class="text-muted">No hay cuentas por cobrar.</td></tr>`;
    $('cxcFoot').innerHTML = cxcFilas.length ? `<tr><td colspan="${conVend ? 3 : 2}">Total</td><td class="num">${cxcFilas.reduce((t, c) => t + c.envios, 0)}</td><td></td><td></td><td class="num">${fmtQ(total)}</td></tr>` : '';
}

function exportarCuentasPorCobrar() {
    exportarExcel('Cuentas_por_cobrar', 'Cuentas por cobrar', cxcFilas.map(c => ({
        'Código': c.cliente_id ? cod(c.cliente_id) : '', 'Cliente': c.cliente, 'Vendedor': c.vendedor, 'Envíos pendientes': c.envios,
        'Venta más antigua': aFecha(c.antigua), 'Días': c.dias, '0 a 30 días': c.edades[0], '31 a 60 días': c.edades[1],
        '61 a 90 días': c.edades[2], 'Más de 90 días': c.edades[3], 'Saldo': c.saldo })));
}

// ---- Mapa de ventas por departamento (una escala de azul: más oscuro = más ventas)
let ventasDepto = [];
const RAMPA_MAPA = ['#cde2fb', '#86b6ef', '#3987e5', '#1c5cab', '#0d366b'], SIN_VENTAS = '#f0efec';
const MEDIDAS_MAPA = { ventas_q: ['Ventas Q', v => fmtQ(v)], ventas_gr: ['Gramos vendidos', v => fmtG(v)], clientes: ['Clientes', v => num(v).toLocaleString('es-GT')] };
const claveDepto = s => norm(s).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function renderMapa() {
    const M = window.MAPA_GT;
    if (!M) return;
    const medida = $('mapaMedida').value, [rotulo, fmtM] = MEDIDAS_MAPA[medida];
    const valor = {};
    ventasDepto.forEach(d => valor[claveDepto(d.departamento)] = d);
    const enMapa = M.departamentos.map(d => ({ ...d, v: num(valor[d.k]?.[medida]) }));
    const total = ventasDepto.reduce((t, d) => t + num(d[medida]), 0);
    // 5 tonos por posición en el ranking: el que menos vende, el más claro; el que más, el más oscuro
    const vals = enMapa.map(d => d.v).filter(v => v > 0).sort((a, b) => a - b);
    const clase = v => vals.length <= 1 ? 4 : Math.round(vals.indexOf(v) / (vals.length - 1) * 4);
    const color = v => !(v > 0) ? SIN_VENTAS : RAMPA_MAPA[clase(v)];
    const top = [...enMapa].filter(d => d.v > 0).sort((a, b) => b.v - a.v).slice(0, 3).map(d => d.k);
    $('mapaGt').innerHTML = `<svg viewBox="0 0 ${M.ancho} ${M.alto}" role="img" aria-label="Mapa de Guatemala: ${rotulo} por departamento">
        ${enMapa.map(d => `<path d="${d.d}" fill="${color(d.v)}" data-k="${d.k}"><title>${esc(d.n)}: ${fmtM(d.v)}</title></path>`).join('')}
        ${enMapa.filter(d => top.includes(d.k)).map(d => `<text x="${d.x}" y="${d.y}" text-anchor="middle">${esc(d.n)}</text>`).join('')}
      </svg><div class="mapa-tip d-none" id="mapaTip"></div>`;
    const tip = $('mapaTip'), caja = $('mapaGt');
    caja.querySelectorAll('path').forEach(p => {
        p.addEventListener('mousemove', e => {
            const d = enMapa.find(x => x.k === p.dataset.k), r = valor[d.k], b = caja.getBoundingClientRect();
            tip.innerHTML = `<b>${esc(d.n)}</b><br>${rotulo}: ${fmtM(d.v)}${total > 0 ? ` · ${fmtPct(d.v / total * 100)}` : ''}${r && medida !== 'clientes' ? `<br>${r.clientes} cliente(s) · ${r.pedidos} pedido(s)` : ''}`;
            tip.classList.remove('d-none');
            tip.style.left = Math.min(e.clientX - b.left + 12, b.width - tip.offsetWidth - 4) + 'px';
            tip.style.top = (e.clientY - b.top + 12) + 'px';
        });
        p.addEventListener('mouseleave', () => tip.classList.add('d-none'));
    });
    const rangos = RAMPA_MAPA.map((c, i) => { const m = vals.filter(v => clase(v) === i); if (!m.length) return '';
        return `<span><i style="background:${c}"></i>${m.length === 1 || m[0] === m[m.length - 1] ? fmtM(m[0]) : `${fmtM(m[0])} – ${fmtM(m[m.length - 1])}`}</span>`; });
    $('mapaLeyenda').innerHTML = rangos.join('') + `<span><i style="background:${SIN_VENTAS}"></i>Sin ventas</span>`;
    $('mapaColMedida').textContent = rotulo;
    const lista = [...ventasDepto].sort((a, b) => num(b[medida]) - num(a[medida]));
    $('mapaBody').innerHTML = lista.map((d, i) => `<tr><td class="text-muted">${i + 1}</td>
        <td><i class="d-inline-block rounded-1 me-2" style="width:10px;height:10px;background:${M.departamentos.some(x => x.k === claveDepto(d.departamento)) ? color(num(d[medida])) : SIN_VENTAS}"></i>${esc(nombreDepto(d.departamento))}</td>
        <td class="num">${fmtM(d[medida])}</td><td class="num">${total > 0 ? fmtPct(num(d[medida]) / total * 100) : '—'}</td></tr>`).join('')
        || '<tr><td colspan="4" class="text-muted">Sin ventas en el periodo.</td></tr>';
    const fuera = ventasDepto.filter(d => !M.departamentos.some(x => x.k === claveDepto(d.departamento)));
    $('mapaNota').textContent = fuera.length ? `No aparecen en el mapa: ${fuera.map(d => `${nombreDepto(d.departamento)} (${fmtM(d[medida])})`).join(', ')}. Complete el departamento de esos clientes.` : 'El departamento es el del cliente de cada venta.';
}

const nombreDepto = k => window.MAPA_GT?.departamentos.find(x => x.k === claveDepto(k))?.n || (k === 'SIN DEPARTAMENTO' ? 'Sin departamento' : k);

function exportarMapa() {
    exportarExcel('Ventas_por_departamento', 'Departamentos', [...ventasDepto].sort((a, b) => num(b.ventas_q) - num(a.ventas_q)).map(d => ({
        'Departamento': nombreDepto(d.departamento), 'Ventas Q': num(d.ventas_q), 'Gramos vendidos': num(d.ventas_gr), 'Clientes': num(d.clientes), 'Pedidos': num(d.pedidos) })));
}

// ---- Tasa preferencial: precio mínimo por gramo de cada vendedor (lo pone el admin)
let tasasPref = [];
const tasaDe = nombre => tasasPref.find(t => (t.vendedor || '').toUpperCase().trim() === String(nombre || '').toUpperCase().trim()) || null;
const miVendedorNombre = () => { const k = (perfil?.vendedor || perfil?.nombre || '').toUpperCase().trim(); return (maestros.vendedores || []).find(v => v.nombre.toUpperCase().trim() === k)?.nombre || null; };

function renderTasas() {
    if (!$('tasasBody')) return;
    const vend = (maestros.vendedores || []).filter(v => v.activo !== false);
    $('tasasBody').innerHTML = vend.map(v => { const t = tasaDe(v.nombre); return `<tr><td class="fw-semibold">${esc(v.nombre)}</td>
        <td><div class="input-group input-group-sm"><span class="input-group-text">Q</span><input type="number" class="form-control text-end tasa-input" data-vendedor="${esc(v.nombre)}" min="0" step="0.01" value="${t ? num(t.precio_minimo) : ''}" placeholder="sin tasa" aria-label="Precio mínimo por gramo de ${esc(v.nombre)}"><span class="input-group-text">/ g</span></div></td>
        <td class="small text-muted">${t ? fmtFecha(String(t.updated_at).slice(0, 10)) : ''}</td></tr>`; }).join('') || '<tr><td colspan="3" class="text-muted">No hay vendedores activos.</td></tr>';
}

function guardarTasa(el) {
    const nombre = el.dataset.vendedor, precio = Math.round(num(el.value) * 100) / 100;
    run(async () => {
        ok(await sb.rpc('guardar_tasa_preferencial', { p_vendedor: nombre, p_precio: precio || 0 }));
        tasasPref = ok(await sb.from('tasas_preferenciales').select('*'));
        renderTasas();
        showAlert(precio > 0 ? `${nombre}: tasa preferencial ${fmtQ(precio)}/g` : `${nombre}: sin tasa preferencial`, 'success');
    });
}

// Venta: aviso de la tasa del vendedor elegido
function mostrarTasaVenta() {
    const t = tasaDe($('vendedorSelect').value);
    $('tasaNota').classList.toggle('d-none', !t);
    $('tasaNota').innerHTML = t ? `<i class="bi bi-tag me-1"></i>Tasa preferencial: precio mínimo <b>${fmtQ(t.precio_minimo)}</b> por gramo de oro.` : '';
}

// Líneas de oro vendidas por debajo de la tasa del vendedor
function lineasBajoTasa(vendedor, lineas) {
    const t = tasaDe(vendedor);
    if (!t) return [];
    return lineas.filter(l => unidadDeTipo((maestros.tipos || []).find(x => x.nombre === l.producto) || {}) === 'GRAMOS' && num(l.cantidad) > 0
        && num(l.valorTotal) / num(l.cantidad) < num(t.precio_minimo) - 0.005)
        .map(l => `• ${l.producto}: ${fmtQ(num(l.valorTotal) / num(l.cantidad))}/g (mínimo ${fmtQ(t.precio_minimo)}/g)`);
}

// Inteligencia: la tasa del usuario que consulta
function renderTasaInt(mio) {
    const nombre = mio?.vendedor || miVendedorNombre(), t = tasaDe(nombre);
    $('intTasa').classList.toggle('d-none', !t);
    if (!t) return;
    const pr = mio?.precio_gramo != null ? num(mio.precio_gramo) : null;
    $('intTasa').className = `alert ${pr === null ? 'alert-warning' : pr >= num(t.precio_minimo) ? 'alert-success' : 'alert-danger'}`;
    $('intTasa').innerHTML = `<i class="bi bi-tag me-1"></i><b>Su tasa preferencial:</b> precio mínimo ${fmtQ(t.precio_minimo)} por gramo de oro.`
        + (pr !== null ? ` Su precio promedio del periodo: <b>${fmtQ(pr)}/g</b> ${pr >= num(t.precio_minimo) ? '(por encima del mínimo)' : '(por debajo del mínimo)'}.` : '');
}

// ---- Ranking: las 5 que más llevan
async function cargarRanking(desde, hasta) {
    const { data, error } = await sb.rpc('ranking_vendedores', { p_desde: desde, p_hasta: hasta, p_orden: $('rankOrden').value, p_limite: 5 });
    $('intRanking').classList.toggle('d-none', !!error);
    if (error) return;
    const medida = $('rankOrden').value, f = medida === 'ventas_gr' ? fmtG : fmtQ;
    const medallas = ['bi-trophy-fill text-warning', 'bi-award-fill text-secondary', 'bi-award-fill', ''];
    const fila = r => `<li class="d-flex align-items-center gap-2 py-1 border-bottom ${r.es_mio ? 'fw-semibold bg-warning-subtle rounded px-1' : ''}">
        <span class="text-muted" style="width: 1.6rem">${r.posicion}</span>${Number(r.posicion) <= 3 ? `<i class="bi ${medallas[Number(r.posicion) - 1]}" ${Number(r.posicion) === 3 ? 'style="color:#b0703a"' : ''}></i>` : '<i class="bi bi-dot"></i>'}
        <span class="flex-grow-1">${esc(r.vendedor)}${r.es_mio ? ' <span class="badge text-bg-warning">usted</span>' : ''}</span>
        <span class="num">${r[medida] != null ? f(r[medida]) : ''}</span></li>`;
    const top = data.filter(r => Number(r.posicion) <= 5), yo = data.find(r => r.es_mio && Number(r.posicion) > 5);
    $('rankLista').innerHTML = (top.map(fila).join('') || '<li class="text-muted">Sin ventas en el periodo.</li>')
        + (yo ? `<li class="text-muted small py-1">…</li>${fila(yo)}` : '');
    $('rankPeriodo').textContent = textoPeriodoInt();
}

// ---- Filtro por jerarquía (equipo de una supervisora)
let intEquipo = null;   // { id, ids: Set, nombres: Set } o null
function equipoPorId(id) {
    const ids = new Set([id, ...perfiles.filter(p => p.supervisor_id === id).map(p => p.id)]);
    const ps = perfiles.filter(p => ids.has(p.id));
    return { id, ids, nombres: new Set(ps.map(nombreVend)), duenos: new Set(ps.map(p => norm(p.nombre || p.usuario))) };
}

// ---- Metas y avance (admin): meta mensual de cada vendedora sobre lo cobrado, con su total
function renderMetas() {
    if (!esAdmin() || !$('metasBody')) return;
    const r = resumenInt;
    const cobradoDe = {};
    (r?.vendedores || []).forEach(x => cobradoDe[String(x.vendedor).toUpperCase().trim()] = num(x.cobrado) + num(x.contado));
    const filas = (maestros.vendedores || []).filter(v => v.activo !== false)
        .filter(v => !intEquipo || intEquipo.nombres.has(v.nombre.toUpperCase().trim()))
        .map(v => { const plan = planVigente(v.nombre), dePlan = plan?.tipo === 'CUMPLIMIENTO';
            return { nombre: v.nombre, meta: dePlan ? num(plan.meta) : num(v.meta_mensual), dePlan, cobrado: cobradoDe[v.nombre.toUpperCase().trim()] || 0 }; })
        .sort((a, b) => (b.meta > 0) - (a.meta > 0) || (b.meta ? b.cobrado / b.meta : 0) - (a.meta ? a.cobrado / a.meta : 0) || a.nombre.localeCompare(b.nombre));
    const barra = p => `<div class="d-flex align-items-center gap-2"><div class="progress flex-grow-1" style="height: 8px" role="progressbar" aria-valuenow="${Math.round(p)}" aria-valuemin="0" aria-valuemax="100">
        <div class="progress-bar ${p >= 100 ? 'bg-success' : p >= 75 ? 'bg-warning' : 'bg-danger'}" style="width: ${Math.min(100, p)}%"></div></div><span class="small" style="width: 3.5rem">${fmtPct(p)}</span></div>`;
    $('metasBody').innerHTML = filas.map(f => `<tr><td class="fw-semibold">${esc(f.nombre)}</td>
        <td>${f.dePlan ? `<div class="text-end">${fmtQ(f.meta)} <span class="badge text-bg-light">del plan</span></div>`
            : `<div class="input-group input-group-sm"><span class="input-group-text">Q</span><input type="number" class="form-control text-end meta-input" data-vendedor="${esc(f.nombre)}" min="0" step="0.01" value="${f.meta || ''}" placeholder="sin meta" aria-label="Meta mensual de ${esc(f.nombre)}"></div>`}</td>
        <td class="num">${fmtQ(f.cobrado)}</td><td>${f.meta > 0 ? barra(f.cobrado / f.meta * 100) : '<span class="small text-muted">sin meta</span>'}</td>
        <td class="num">${f.meta > 0 ? (f.cobrado >= f.meta ? '<span class="text-success">cumplida</span>' : fmtQ(f.meta - f.cobrado)) : ''}</td></tr>`).join('')
        || '<tr><td colspan="5" class="text-muted">No hay vendedoras activas.</td></tr>';
    const conMeta = filas.filter(f => f.meta > 0), meta = conMeta.reduce((t, f) => t + f.meta, 0), cob = conMeta.reduce((t, f) => t + f.cobrado, 0);
    $('metasFoot').innerHTML = `<tr><td>Total (${conMeta.length} con meta)</td><td class="num">${fmtQ(meta)}</td><td class="num">${fmtQ(cob)}</td><td>${meta > 0 ? barra(cob / meta * 100) : ''}</td><td class="num">${meta > cob ? fmtQ(meta - cob) : ''}</td></tr>`;
    $('metasTotal').textContent = meta > 0 ? `Meta total ${fmtQ(meta)} · avance ${fmtPct(cob / meta * 100)} · ${conMeta.filter(f => f.cobrado >= f.meta).length} de ${conMeta.length} cumplidas` : 'Sin metas configuradas';
    $('metasPeriodo').textContent = r ? `· cobrado del ${fmtFecha(r.desde)} al ${fmtFecha(r.hasta)}` : '';
}

function guardarMeta(el) {
    const nombre = el.dataset.vendedor, valor = Math.round(num(el.value) * 100) / 100;
    if (valor < 0) { el.reportValidity(); return; }
    run(async () => {
        ok(await sb.from('vendedores').update({ meta_mensual: valor }).eq('nombre', nombre));
        const v = maestros.vendedores.find(x => x.nombre === nombre);
        if (v) v.meta_mensual = valor;
        renderMetas();
        if ($('asigComisiones')) renderAsignaciones();
        showAlert(`${nombre}: meta mensual ${valor > 0 ? fmtQ(valor) : 'sin meta'}`, 'success');
    });
}

// ---------------------------------------------------------------- asesoras nuevas, fotos, organigrama, top y rangos
const NUEVAS = '__NUEVAS__';
let planNuevas = [], rangoHoy = null, rangosCanal = null;
const sumarMeses = (iso, n) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, d)).toISOString().slice(0, 10); };
const vendedorDe = p => (maestros.vendedores || []).find(v => v.nombre.toUpperCase().trim() === nombreVend(p)) || null;
const finNueva = v => v?.fecha_ingreso ? sumarMeses(v.fecha_ingreso, 6) : null;
const esNueva = (v, dia = hoyISO()) => !!v?.fecha_ingreso && String(v.fecha_ingreso).slice(0, 10) <= dia && dia < finNueva(v);
const badgeNueva = v => !v?.fecha_ingreso ? '' : esNueva(v)
    ? `<span class="badge text-bg-info" title="Nueva hasta ${fmtFecha(finNueva(v))}">Nueva</span>` : '<span class="badge text-bg-light">Antigua</span>';
const urlFoto = ruta => ruta ? sb.storage.from('fotos').getPublicUrl(ruta).data.publicUrl : null;
const avatarHtml = (nombre, foto, extra = '') => foto
    ? `<img class="avatar ${extra}" src="${esc(urlFoto(foto))}" alt="${esc(nombre)}" loading="lazy">`
    : `<span class="avatar ${extra}" aria-hidden="true">${esc(iniciales(nombre))}</span>`;

// ---- Plan de asesoras nuevas (resumen en Maestros → Comisiones)
function renderNuevasResumen() {
    if (!$('planNuevasResumen')) return;
    const vig = planVigente(NUEVAS), nuevas = (maestros.vendedores || []).filter(v => v.activo !== false && esNueva(v));
    const conPlan = nuevas.filter(v => planVigente(v.nombre));
    $('planNuevasResumen').innerHTML = (vig ? `<div><b>Vigente desde ${nombreMes(String(vig.desde).slice(0, 10))}:</b> ${vig.tipo === 'PRECIO_GRAMO' ? 'por precio del gramo' : `meta ${fmtQ(vig.meta)} cobrada`} · ${esc(textoTramos(vig.tramos, vig.tipo))}</div>`
        : '<div class="text-muted">Todavía no hay plan de asesoras nuevas.</div>')
        + `<div class="mt-1">Asesoras nuevas hoy (${nuevas.length}): ${nuevas.map(v => `${esc(v.nombre)} <span class="text-muted">(hasta ${fmtFecha(finNueva(v))}${planVigente(v.nombre) ? ', con plan propio' : ''})</span>`).join(', ') || '<span class="text-muted">ninguna (ponga su fecha de ingreso en la tabla)</span>'}</div>`
        + (conPlan.length ? `<div class="small text-muted">Las que tienen plan propio usan el suyo.</div>` : '');
}

// ---- Fotos (Usuarios)
function subirFoto(uid) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/jpeg,image/png,image/webp';
    inp.onchange = () => {
        const f = inp.files[0];
        if (!f) return;
        if (f.size > 3 * 1024 * 1024) { showAlert('La foto pesa más de 3 MB.', 'warning'); return; }
        run(async () => {
            const ruta = `${uid}-${Date.now()}.${(f.name.split('.').pop() || 'jpg').toLowerCase()}`;
            ok(await sb.storage.from('fotos').upload(ruta, f, { contentType: f.type, upsert: false }));
            ok(await sb.from('perfiles').update({ foto: ruta }).eq('id', uid));
            await cargarPerfiles();
            loadUsuarios();
            showAlert('Foto actualizada', 'success');
        });
    };
    inp.click();
}

// ---- Organigrama de una bodega: supervisoras y su equipo (Jerarquías)
function renderOrganigrama(cont, bodega, periodo) {
    const deBodega = perfiles.filter(p => p.activo && p.rol !== 'admin' && norm(p.tienda) === norm(bodega));
    const ids = new Set(deBodega.map(p => p.id));
    // Las superioras de la bodega se muestran aunque estén en otra bodega
    deBodega.forEach(p => { if (p.supervisor_id && !ids.has(p.supervisor_id)) { const s = perfiles.find(x => x.id === p.supervisor_id); if (s) { deBodega.push(s); ids.add(s.id); } } });
    if (!deBodega.length) { cont.innerHTML = '<span class="text-muted small">No hay usuarios activos en esta bodega.</span>'; return; }
    const hijos = id => deBodega.filter(p => p.supervisor_id === id).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
    const nodo = p => { const v = vendedorDe(p), h = hijos(p.id);
        return `<li><button type="button" class="org-nodo" data-uid="${p.id}" data-periodo="${periodo || ''}">${avatarHtml(p.nombre || p.usuario, p.foto)}
            <span><span class="fw-semibold">${esc(p.nombre || p.usuario)}</span>
            <span class="d-block small text-muted">${ROLES[p.rol] || 'Vendedor'}${norm(p.tienda) !== norm(bodega) ? ` · ${esc(p.tienda || 'sin bodega')}` : ''} ${badgeNueva(v)}${h.length ? ` · ${h.length} a cargo` : ''}</span></span></button>
            ${h.length ? `<ul>${h.map(nodo).join('')}</ul>` : ''}</li>`; };
    const raices = deBodega.filter(p => !p.supervisor_id || !ids.has(p.supervisor_id));
    const jefes = raices.filter(p => hijos(p.id).length), solos = raices.filter(p => !hijos(p.id).length);
    cont.innerHTML = `<ul>${jefes.map(nodo).join('')}</ul>`
        + (solos.length ? `<div class="small text-muted mt-2 mb-1">${jefes.length ? 'Sin supervisora asignada' : 'Equipo'}</div><ul>${solos.map(nodo).join('')}</ul>` : '');
}

// ---- Ficha de una persona (clic en el organigrama)
let fichaModal;
function abrirFicha(uid, periodo) {
    const [desde, hasta] = periodo === 'mes' || !periodo ? [hoyISO().slice(0, 8) + '01', hoyISO()] : rangoPeriodo();
    run(async () => {
        const r = ok(await sb.rpc('resumen_usuario', { p_usuario: uid, p_desde: desde, p_hasta: hasta }));
        const p = perfiles.find(x => x.id === uid) || {}, v = vendedorDe(p);
        fichaModal ??= new bootstrap.Modal($('fichaModal'));
        $('fichaCabecera').innerHTML = `${avatarHtml(r.usuario, r.foto, 'avatar-xl')}<div><h5 class="modal-title mb-0" id="fichaTitulo">${esc(r.usuario)}</h5>
            <div class="small text-muted">${ROLES[r.rol] || 'Vendedor'} · ${esc(r.tienda || 'sin bodega')}${p.supervisor_id ? ` · a cargo de ${esc(nombreUsuario(p.supervisor_id))}` : ''}</div>
            <div class="small">${r.fecha_ingreso ? `Ingresó el ${fmtFecha(r.fecha_ingreso)} ${badgeNueva(v)}` : ''}${r.vendedor ? ` · vendedor ${esc(r.vendedor)}` : ' · <span class="text-warning-emphasis">sin vendedor vinculado</span>'}</div></div>`;
        $('fichaPeriodo').textContent = `Del ${fmtFecha(r.desde || desde)} al ${fmtFecha(r.hasta || hasta)}`;
        const k = (t, val, sub = '') => `<div class="col-6 col-md-3"><div class="border rounded p-2 h-100"><div class="small text-muted">${t}</div><div class="fw-semibold">${val}</div><div class="small text-muted">${sub}</div></div></div>`;
        const cumpl = r.cumplimiento != null ? num(r.cumplimiento) : null;
        $('fichaKpis').innerHTML = !r.vendedor ? k('Cuentas por cobrar', fmtQ(r.cartera?.por_cobrar), `${r.cartera?.clientes || 0} cliente(s)`)
            : k('Vendido', fmtQ(r.ventas_q), `${fmtG(r.ventas_gr)} · ${r.pedidos} pedido(s)`)
            + k('Precio promedio', r.precio_gramo != null ? `${fmtQ(r.precio_gramo)}/g` : '—', 'del gramo de oro')
            + k('Cobrado', fmtQ(num(r.cobrado) + num(r.contado)), `${r.pagos} abono(s)${num(r.contado) ? ` + ${fmtQ(r.contado)} de contado` : ''}`)
            + k('Comisión', fmtQ(r.comision), cumpl != null ? `cumplimiento ${fmtPct(cumpl)}` : '')
            + k('Meta', num(r.meta) ? fmtQ(r.meta) : 'sin meta', num(r.meta) ? `avance ${fmtPct((num(r.cobrado) + num(r.contado)) / num(r.meta) * 100)}` : '')
            + k('Cuentas por cobrar', fmtQ(r.cartera?.por_cobrar), `${r.cartera?.clientes || 0} cliente(s) con saldo`)
            + k('Efectivo en caja', fmtQ(r.caja), '')
            + k('Clientes atendidos', r.clientes, 'en el periodo');
        $('fichaDetalle').innerHTML = (r.detalle_comision || []).map(x => `<tr><td>${esc(x.esquema)}</td><td class="num">${x.ventas_q != null ? fmtQ(x.ventas_q) : '—'}</td>
            <td class="num">${x.precio != null ? `desde ${fmtQ(x.precio)}/g` : x.cumplimiento != null ? fmtPct(x.cumplimiento) : '—'}</td>
            <td class="num">${x.pct != null ? fmtPct(x.pct) : '—'}</td><td class="num fw-semibold">${fmtQ(x.comision)}</td></tr>`).join('')
            || '<tr><td colspan="5" class="text-muted">Sin comisión en el periodo.</td></tr>';
        fichaModal.show();
    });
}

// ---- Top vendedoras gamificado (solo posiciones)
async function cargarTop(hasta) {
    const mes = String(hasta || hoyISO()).slice(0, 8) + '01';
    const { data, error } = await sb.rpc('ranking_gamificado', { p_mes: mes });
    $('intRanking').classList.toggle('d-none', !!error);
    if (error) return;
    const mov = r => r.posicion_anterior == null ? '<span class="mov mov-nueva">★ Nueva en el ranking</span>'
        : Number(r.posicion_anterior) > Number(r.posicion) ? `<span class="mov mov-sube">▲ subió ${Number(r.posicion_anterior) - Number(r.posicion)}</span>`
        : Number(r.posicion_anterior) < Number(r.posicion) ? `<span class="mov mov-baja">▼ bajó ${Number(r.posicion) - Number(r.posicion_anterior)}</span>`
        : '<span class="mov mov-igual">= mismo lugar</span>';
    const top = data.filter(r => Number(r.posicion) <= 5), por = n => top.find(r => Number(r.posicion) === n);
    const col = n => { const r = por(n); if (!r) return `<div class="podio-col podio-${n}"><div class="podio-base opacity-25">${n}</div></div>`;
        return `<div class="podio-col podio-${n}">${n === 1 ? '<div class="fs-4" aria-hidden="true">👑</div>' : ''}${avatarHtml(r.vendedor, r.foto, 'avatar-xl')}
            <div class="fw-semibold small mt-1 ${r.es_mio ? 'text-primary' : ''}">${esc(r.vendedor)}${r.es_mio ? ' (usted)' : ''}</div>
            <div class="small text-muted">${esc(r.tienda || '')}</div>${mov(r)}<div class="podio-base">${n}</div></div>`; };
    $('topPodio').innerHTML = top.length ? col(2) + col(1) + col(3) : '<div class="text-muted small">Todavía no hay cobros este mes.</div>';
    const fila = r => `<li class="d-flex align-items-center gap-2 py-2 border-bottom ${r.es_mio ? 'bg-warning-subtle rounded px-1' : ''}">
        <span class="fw-bold text-muted" style="width: 1.8rem">${r.posicion}°</span>${avatarHtml(r.vendedor, r.foto)}
        <span class="flex-grow-1"><span class="fw-semibold">${esc(r.vendedor)}</span>${r.es_mio ? ' <span class="badge text-bg-warning">usted</span>' : ''}<span class="d-block small text-muted">${esc(r.tienda || '')}</span></span>${mov(r)}</li>`;
    const yo = data.find(r => r.es_mio && Number(r.posicion) > 5);
    $('rankLista').innerHTML = top.filter(r => Number(r.posicion) > 3).map(fila).join('') + (yo ? `<li class="text-muted small pt-2">Su lugar:</li>${fila(yo)}` : '');
    $('rankPeriodo').textContent = `· ${nombreMes(mes)}`;
}

// ---- Rangos permitidos de negociación
async function cargarRangoHoy() {
    const { data } = await sb.from('rangos_negociacion').select('*').eq('fecha', hoyISO()).maybeSingle();
    rangoHoy = data || null;
    const txt = rangoHoy ? `Rango permitido hoy: <b>${fmtQ(rangoHoy.precio_minimo)}</b> a <b>${fmtQ(rangoHoy.precio_maximo)}</b> por gramo de oro${rangoHoy.nota ? ` · ${esc(rangoHoy.nota)}` : ''}` : '';
    $('intRango').classList.toggle('d-none', !rangoHoy);
    $('intRango').innerHTML = rangoHoy ? `<i class="bi bi-arrows-collapse-vertical me-1"></i>${txt} <span class="small text-muted">(se actualiza en tiempo real)</span>` : '';
    $('rangoNotaVenta').classList.toggle('d-none', !rangoHoy);
    $('rangoNotaVenta').innerHTML = rangoHoy ? `<i class="bi bi-arrows-collapse-vertical me-1"></i>${txt}.` : '';
}

function iniciarRangosVivo() {
    cargarRangoHoy();
    try {
        rangosCanal = sb.channel('rangos-negociacion')
            .on('postgres_changes', { event: '*', schema: CFG.SCHEMA || 'tiendaariga', table: 'rangos_negociacion' }, () => { cargarRangoHoy(); if ($('rangos').classList.contains('active')) cargarRangos(); })
            .subscribe();
    } catch { /* sin tiempo real: queda la consulta periódica */ }
    setInterval(cargarRangoHoy, 60000);
}

function lineasFueraRango(lineas) {
    if (!rangoHoy) return [];
    return lineas.filter(l => unidadDeTipo((maestros.tipos || []).find(x => x.nombre === l.producto) || {}) === 'GRAMOS' && num(l.cantidad) > 0)
        .map(l => ({ l, p: num(l.valorTotal) / num(l.cantidad) }))
        .filter(x => x.p < num(rangoHoy.precio_minimo) - 0.005 || x.p > num(rangoHoy.precio_maximo) + 0.005)
        .map(x => `• ${x.l.producto}: ${fmtQ(x.p)}/g (permitido ${fmtQ(rangoHoy.precio_minimo)} a ${fmtQ(rangoHoy.precio_maximo)})`);
}

let rangosLista = [];
function registrarRangos() {
    $('rangos-tab').addEventListener('shown.bs.tab', cargarRangos);
    $('rangoForm').addEventListener('submit', e => {
        e.preventDefault();
        const min = num($('rangoMin').value), max = num($('rangoMax').value);
        if (max < min) { showAlert('El precio máximo no puede ser menor que el mínimo.', 'warning'); return; }
        run(async () => {
            ok(await sb.rpc('guardar_rango_negociacion', { p_fecha: $('rangoFecha').value, p_minimo: min, p_maximo: max, p_nota: $('rangoNota').value.trim() || null }));
            showAlert(`Rango del ${fmtFecha($('rangoFecha').value)} guardado: ${fmtQ(min)} a ${fmtQ(max)} por gramo.`, 'success');
            await cargarRangos(); await cargarRangoHoy();
        });
    });
    $('rangoCopiar').addEventListener('click', () => {
        const ant = rangosLista.find(r => String(r.fecha).slice(0, 10) < $('rangoFecha').value);
        if (!ant) { showAlert('No hay un rango anterior para copiar.', 'info'); return; }
        $('rangoMin').value = num(ant.precio_minimo); $('rangoMax').value = num(ant.precio_maximo); $('rangoNota').value = ant.nota || '';
    });
    $('rangosBody').addEventListener('click', e => {
        const b = e.target.closest('[data-rango]'); if (!b) return;
        const r = rangosLista.find(x => String(x.fecha).slice(0, 10) === b.dataset.fecha);
        if (b.dataset.rango === 'editar') { $('rangoFecha').value = b.dataset.fecha; $('rangoMin').value = num(r.precio_minimo); $('rangoMax').value = num(r.precio_maximo); $('rangoNota').value = r.nota || ''; $('rangoMin').focus(); }
        if (b.dataset.rango === 'borrar' && confirm(`¿Borrar el rango del ${fmtFecha(b.dataset.fecha)}?`))
            run(async () => { ok(await sb.rpc('eliminar_rango_negociacion', { p_fecha: b.dataset.fecha })); await cargarRangos(); await cargarRangoHoy(); showAlert('Rango borrado', 'success'); });
    });
}

async function cargarRangos() {
    if (!$('rangoFecha').value) $('rangoFecha').value = hoyISO();
    const desde = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
    const { data, error } = await sb.from('rangos_negociacion').select('*').gte('fecha', desde).order('fecha', { ascending: false });
    if (error) { $('rangosBody').innerHTML = `<tr><td colspan="6" class="text-danger">${/rangos_negociacion/.test(error.message) ? 'Falta ejecutar el script 44 en Supabase.' : esc(error.message)}</td></tr>`; return; }
    rangosLista = data;
    $('rangosBody').innerHTML = data.map(r => { const f = String(r.fecha).slice(0, 10);
        return `<tr${f === hoyISO() ? ' class="table-warning"' : ''}><td class="fw-semibold">${fmtFecha(f)}${f === hoyISO() ? ' <span class="badge text-bg-warning">hoy</span>' : ''}</td>
        <td class="num">${fmtQ(r.precio_minimo)}</td><td class="num">${fmtQ(r.precio_maximo)}</td><td class="small">${esc(r.nota)}</td>
        <td class="small text-muted">${fmtFechaHora(r.updated_at)}</td>
        <td class="text-end text-nowrap"><button type="button" class="btn btn-outline-secondary btn-sm" data-rango="editar" data-fecha="${f}" title="Editar" aria-label="Editar"><i class="bi bi-pencil"></i></button>
          <button type="button" class="btn btn-outline-danger btn-sm" data-rango="borrar" data-fecha="${f}" title="Borrar" aria-label="Borrar"><i class="bi bi-trash"></i></button></td></tr>`; }).join('')
        || '<tr><td colspan="6" class="text-muted">Todavía no hay rangos.</td></tr>';
}

// ---- Filtro de vendedores de Inteligencia según la bodega (con su superior)
function poblarIntVendedor() {
    const bodega = $('intBodega').value, prev = $('intVendedor').value;
    const base = perfiles.filter(p => p.activo && p.rol !== 'admin' && (esAdmin() || p.id === perfil.id || p.supervisor_id === perfil.id));
    const lista = bodega ? base.filter(p => norm(p.tienda) === norm(bodega)) : base;
    const sup = id => perfiles.find(x => x.id === id);
    const etiqueta = p => `${esc(p.nombre || p.usuario)}${p.id === perfil.id ? ' (yo)' : ''}${p.supervisor_id ? ` — a cargo de ${esc(sup(p.supervisor_id)?.nombre || '')}` : ''}`;
    // Equipos: supervisoras que tienen gente en esta bodega (o todas sin bodega)
    const sups = esAdmin() ? perfiles.filter(s => s.activo && lista.some(p => p.supervisor_id === s.id)) : [];
    let html = `<option value="">${bodega ? `Toda la bodega ${esc(bodega)}` : esAdmin() ? 'Todos' : 'Todo mi equipo'}</option>`;
    if (sups.length) html += `<optgroup label="Equipos (jerarquía)">${sups.map(s => `<option value="eq:${s.id}">Equipo de ${esc(s.nombre || s.usuario)} (${perfiles.filter(p => p.supervisor_id === s.id).length + 1})</option>`).join('')}</optgroup>`;
    if (bodega) {
        const grupos = {};
        lista.forEach(p => (grupos[p.supervisor_id ? (sup(p.supervisor_id)?.nombre || 'Otra supervisora') : (p.rol === 'supervisor' ? 'Supervisoras' : 'Sin supervisora')] ??= []).push(p));
        html += Object.entries(grupos).map(([g, ps]) => `<optgroup label="${esc(g === 'Supervisoras' || g === 'Sin supervisora' ? g : `A cargo de ${g}`)}">${ps.map(p => `<option value="${p.id}">${etiqueta(p)}</option>`).join('')}</optgroup>`).join('');
    } else {
        html += (sups.length ? '<optgroup label="Personas">' : '') + lista.map(p => `<option value="${p.id}">${etiqueta(p)}</option>`).join('') + (sups.length ? '</optgroup>' : '');
    }
    $('intVendedor').innerHTML = html;
    $('intVendedor').value = [...$('intVendedor').options].some(o => o.value === prev) ? prev : '';
}

function renderInteligencia() {
    const d = indicadores;
    const bodega = $('intBodega').value;
    $('kpiGramosAlcance').textContent = bodega ? `(${bodega})` : '(todas las bodegas)';
    const vend = veEquipo() && $('intVendedor').value ? $('intVendedor').selectedOptions[0].textContent : '';
    $('intAlcance').textContent = (vend ? `Clientes de ${vend}` : esAdmin() ? 'Clientes de todos los vendedores' : esSupervisor() ? 'Sus clientes y los de su equipo' : 'Sus clientes')
        + (bodega ? ` · cartera de clientes cuya última compra fue en ${bodega}` : ' · todas las bodegas')
        + (bodega && d.usuarios_bodega?.length ? ` · usuarios: ${d.usuarios_bodega.join(', ')}` : '');
    const fila = (a, b) => `<div class="fila"><span>${a}</span><b>${b}</b></div>`;

    // 1. Cartera por cobrar
    $('kpiCartera').textContent = fmtQ(d.cartera.por_cobrar);
    $('kpiCarteraSub').innerHTML = fila('Clientes con saldo', `${d.cartera.clientes_con_saldo} de ${d.cartera.clientes}`)
        + (num(d.cartera.saldo_a_favor) ? fila('Saldo a favor de clientes', fmtQ(d.cartera.saldo_a_favor)) : '');

    // 2. Gramos disponibles por tipo + en tránsito
    const porTipo = {};
    d.gramos.forEach(g => porTipo[g.tipo] = (porTipo[g.tipo] || 0) + num(g.gramos));
    const total = Object.values(porTipo).reduce((a, b) => a + b, 0);
    const transito = d.transito.reduce((a, t) => a + num(t.gramos), 0);
    $('kpiGramos').textContent = fmtG(total);
    $('kpiGramosSub').innerHTML = Object.entries(porTipo).map(([t, g]) => fila(esc(t), fmtG(g))).join('')
        + (transito ? fila('<i class="bi bi-truck"></i> En tránsito (no incluido)', fmtG(transito)) : '')
        + (d.traslados_por_recibir ? fila('Traslados por recibir', d.traslados_por_recibir) : '');

    // 3. Precio promedio del gramo vendido (general y por tipo)
    const p = d.promedio;
    $('kpiPromedio').textContent = num(p.gramos) ? `${fmtQ(num(p.valor) / num(p.gramos))} / g` : 'Sin ventas';
    $('kpiPromedioSub').innerHTML = p.por_tipo.map(t => fila(esc(t.tipo), `${fmtQ(num(t.valor) / num(t.gramos))} / g`)).join('')
        + fila('Gramos vendidos', fmtG(p.gramos)) + fila('Valor vendido', fmtQ(p.valor));

    // Gramos por bodega: una columna por tipo
    const tipos = [...new Set(d.gramos.map(g => g.tipo))].sort();
    const bodegas = {};
    d.gramos.forEach(g => (bodegas[g.tienda] ??= {})[g.tipo] = num(g.gramos));
    const totalFila = b => tipos.reduce((a, t) => a + (bodegas[b][t] || 0), 0);
    const celda = v => `<td class="num ${v < 0 ? 'saldo-negativo' : ''}">${v === undefined ? '' : fmt(v)}</td>`;
    $('intGramosHead').innerHTML = `<tr><th>Bodega</th>${tipos.map(t => `<th class="num">${esc(t)}</th>`).join('')}<th class="num">Total</th></tr>`;
    $('intGramosBody').innerHTML = Object.keys(bodegas).sort().map(b =>
        `<tr><td>${esc(b)}</td>${tipos.map(t => celda(bodegas[b][t])).join('')}${celda(totalFila(b))}</tr>`).join('')
        || `<tr><td colspan="${tipos.length + 2}" class="text-muted">Sin inventario en gramos</td></tr>`;
    $('intGramosFoot').innerHTML = `<tr><td>Total</td>${tipos.map(t => celda(porTipo[t])).join('')}${celda(total)}</tr>`;

    // Evolución mensual: un gráfico por tipo (oro y plata tienen escalas muy distintas)
    const meses = [];
    for (let i = 11; i >= 0; i--) {
        const [y, m] = hoyISO().split('-').map(Number);
        meses.push(new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
    }
    const tiposMes = [...new Set(d.mensual.map(x => x.tipo))].sort();
    $('intGraficos').innerHTML = tiposMes.length ? '' : '<p class="text-muted small mb-0">Sin ventas por gramo en los últimos 12 meses.</p>';
    tiposMes.forEach(t => {
        const puntos = meses.map(mes => {
            const x = d.mensual.find(r => r.mes === mes && r.tipo === t);
            return { mes, gramos: x ? num(x.gramos) : 0, valor: x ? num(x.valor) / num(x.gramos) : null };
        });
        const div = document.createElement('div');
        $('intGraficos').appendChild(div);
        graficoLinea(div, `${t} · Q por gramo`, puntos);
    });
    $('intMensualBody').innerHTML = [...d.mensual].reverse().map(x => `<tr><td>${etiquetaMes(x.mes)}</td><td>${esc(x.tipo)}</td>
        <td class="num">${fmt(x.gramos)}</td><td class="num">${fmtQ(x.valor)}</td><td class="num">${fmtQ(num(x.valor) / num(x.gramos))}</td></tr>`).join('');
}

// Línea simple en SVG: una serie, un eje, cuadrícula tenue, marcadores con anillo,
// etiqueta directa en el último valor y tooltip con guía al pasar el cursor.
function graficoLinea(cont, titulo, puntos) {
    const W = 600, H = 150, M = { t: 14, r: 56, b: 22, l: 58 };
    const vals = puntos.map(p => p.valor).filter(v => v !== null);
    let min = Math.min(...vals), max = Math.max(...vals);
    if (min === max) { min *= 0.9; max *= 1.1; }
    const pad = (max - min) * 0.15; min -= pad; max += pad;
    const x = i => M.l + i * (W - M.l - M.r) / (puntos.length - 1);
    const y = v => M.t + (max - v) * (H - M.t - M.b) / (max - min);
    const ticks = [0, 0.5, 1].map(f => min + (max - min) * f);

    // Tramos de línea: se cortan en los meses sin ventas
    let d = '', abierto = false;
    puntos.forEach((p, i) => {
        if (p.valor === null) { abierto = false; return; }
        d += `${abierto ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.valor).toFixed(1)}`; abierto = true;
    });
    const ultimo = [...puntos.keys()].reverse().find(i => puntos[i].valor !== null);
    const ancho = (W - M.l - M.r) / (puntos.length - 1);

    cont.className = 'viz';
    cont.innerHTML = `<div class="viz-titulo">${esc(titulo)}</div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(titulo)}, últimos 12 meses">
        <g class="grid">${ticks.map(t => `<line x1="${M.l}" x2="${W - M.r}" y1="${y(t)}" y2="${y(t)}"></line>`).join('')}</g>
        <g class="eje">${ticks.map(t => `<text x="${M.l - 6}" y="${y(t) + 4}" text-anchor="end">Q${Math.round(t).toLocaleString('es-GT')}</text>`).join('')}
          ${puntos.map((p, i) => i % 2 === (puntos.length - 1) % 2 ? `<text x="${x(i)}" y="${H - 4}" text-anchor="middle">${etiquetaMes(p.mes)}</text>` : '').join('')}</g>
        <line class="guia" y1="${M.t}" y2="${H - M.b}"></line>
        <path class="linea" d="${d}"></path>
        ${puntos.map((p, i) => p.valor === null ? '' : `<circle class="punto" cx="${x(i)}" cy="${y(p.valor)}" r="4"></circle>`).join('')}
        ${ultimo !== undefined ? `<text class="etiqueta" x="${x(ultimo) + 8}" y="${y(puntos[ultimo].valor) + 4}">Q${fmt(puntos[ultimo].valor)}</text>` : ''}
        ${puntos.map((p, i) => `<rect class="zona" data-i="${i}" x="${x(i) - ancho / 2}" y="${M.t}" width="${ancho}" height="${H - M.t - M.b}"></rect>`).join('')}
      </svg>
      <div class="viz-tooltip"></div>`;

    const svg = cont.querySelector('svg'), guia = cont.querySelector('.guia'), tip = cont.querySelector('.viz-tooltip');
    svg.addEventListener('mousemove', e => {
        const z = e.target.closest('.zona');
        if (!z) return;
        const i = Number(z.dataset.i), p = puntos[i], escala = svg.getBoundingClientRect().width / W;
        guia.setAttribute('x1', x(i)); guia.setAttribute('x2', x(i)); guia.style.opacity = 1;
        tip.innerHTML = `${etiquetaMes(p.mes)}<br>` + (p.valor === null ? 'Sin ventas'
            : `<b>Q${fmt(p.valor)}</b> / g · ${fmtG(p.gramos)}`);
        tip.style.left = `${x(i) * escala}px`;
        tip.style.top = `${(p.valor === null ? M.t : y(p.valor)) * escala + cont.querySelector('.viz-titulo').offsetHeight}px`;
        tip.style.opacity = 1;
    });
    svg.addEventListener('mouseleave', () => { guia.style.opacity = 0; tip.style.opacity = 0; });
}

function exportGramos() {
    if (!indicadores) return;
    exportarExcel('Gramos_por_bodega', 'Gramos por bodega', indicadores.gramos.map(g => ({
        'Bodega': g.tienda, 'Tipo': g.tipo, 'Gramos': num(g.gramos),
    })));
}

// ---------------------------------------------------------------- traslados entre bodegas
let trasladosFilas = [];

// El vendedor envía desde su tienda; el administrador desde cualquiera
function puedeRecibir(t) { return t.estado === 'ENVIADO' && (esAdmin() || t.destino === perfil?.tienda); }
function puedeAnular(t) {
    return t.estado === 'ENVIADO' && (esAdmin() || [t.origen, t.destino].includes(perfil?.tienda) || t.enviado_por === perfil?.id);
}

async function actualizarBadgeTraslados() {
    const { data } = await sb.from('traslados').select('id,destino').eq('estado', 'ENVIADO');
    const n = (data || []).filter(t => esAdmin() || t.destino === perfil?.tienda).length;
    for (const id of ['badgeTraslados', 'badgeTrasladosMenu']) {
        $(id).textContent = n;
        $(id).classList.toggle('d-none', !n);
    }
}

function loadTraslados() {
    run(async () => {
        const [filas] = await Promise.all([
            fetchAll(() => sb.from('traslados').select('*').order('id', { ascending: false })),
            cargarPerfiles(),
        ]);
        trasladosFilas = filas;
        // Formulario
        const activas = maestros.tiendas.filter(x => x.activo !== false).map(x => x.nombre);
        const sinTienda = !esAdmin() && !perfil?.tienda;
        $('trasladoSinTienda').classList.toggle('d-none', !sinTienda);
        $('trasladoForm').querySelectorAll('input, select, button').forEach(el => el.disabled = sinTienda);
        if (esAdmin()) repoblar('trasladoOrigen', activas, 'Seleccione...');
        else { populateDropdown('trasladoOrigen', perfil?.tienda ? [perfil.tienda] : [], '—'); $('trasladoOrigen').value = perfil?.tienda || ''; $('trasladoOrigen').disabled = true; }
        repoblar('trasladoProducto', tiposConInventario(), 'Seleccione...');
        if (!$('trasladoFecha').value) $('trasladoFecha').value = hoyISO();
        prepararDestinos();
        mostrarSaldoTraslado();
        renderTraslados();
        actualizarBadgeTraslados();
    });
}

function prepararDestinos() {
    const origen = $('trasladoOrigen').value;
    repoblar('trasladoDestino', maestros.tiendas.filter(x => x.activo !== false && x.nombre !== origen).map(x => x.nombre), 'Seleccione...');
    const ref = referencias.find(r => r.nombre === $('trasladoProducto').value);
    $('trasladoUnidad').textContent = ref ? `(${ref.unidad.toLowerCase()})` : '';
}

async function mostrarSaldoTraslado() {
    const o = $('trasladoOrigen').value, p = $('trasladoProducto').value;
    if (!o || !p) { $('trasladoSaldo').textContent = ''; return; }
    const { data } = await sb.from('inventario').select('saldo').eq('kt', o.trim().toUpperCase()).eq('kp', p.trim().toUpperCase());
    $('trasladoSaldo').textContent = `Disponible en ${o}: ${data?.length ? fmt(data[0].saldo) : 'sin inventario cargado'}`;
    $('trasladoSaldo').dataset.saldo = data?.length ? data[0].saldo : 0;
}

function renderTraslados() {
    const usuario = id => nombreUsuario(id) || '';
    const fechaHora = f => f ? new Date(f).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' }) : '';
    const insignia = { ENVIADO: 'text-bg-warning', RECIBIDO: 'text-bg-success', ANULADO: 'text-bg-secondary' };
    const nombreEstado = { ENVIADO: 'En tránsito', RECIBIDO: 'Recibido', ANULADO: 'Anulado' };
    const botones = t => (puedeRecibir(t) ? `<button type="button" class="btn btn-gold btn-sm" data-accion="recibir" data-id="${t.id}"><i class="bi bi-box-arrow-in-down"></i> Recibir</button> ` : '')
        + (puedeAnular(t) ? `<button type="button" class="btn btn-outline-danger btn-sm" data-accion="anular" data-id="${t.id}">${t.destino === perfil?.tienda && !esAdmin() ? 'Rechazar' : 'Anular'}</button>` : '');

    const pendientes = trasladosFilas.filter(puedeRecibir);
    $('porRecibirBody').innerHTML = pendientes.map(t => `<tr><td>${t.id}</td><td>${fmtFecha(t.fecha_envio)}</td><td>${esc(t.origen)}</td><td>${esc(t.destino)}</td>
        <td>${esc(t.producto)}</td><td class="num fw-semibold">${fmt(t.cantidad)}</td><td>${esc(usuario(t.enviado_por))}</td><td>${esc(t.observaciones)}</td>
        <td class="text-nowrap">${botones(t)}</td></tr>`).join('')
        || '<tr><td colspan="9" class="text-muted">No hay traslados pendientes por recibir.</td></tr>';

    const e = $('filterTrasladoEstado').value;
    $('trasladosBody').innerHTML = trasladosFilas.filter(t => !e || t.estado === e).map(t => `<tr>
        <td>${t.id}</td><td>${fmtFecha(t.fecha_envio)}<div class="small text-muted">${esc(usuario(t.enviado_por))}</div></td>
        <td>${esc(t.origen)} → ${esc(t.destino)}</td><td>${esc(t.producto)}</td><td class="num">${fmt(t.cantidad)}</td>
        <td><span class="badge ${insignia[t.estado]}">${nombreEstado[t.estado]}</span></td>
        <td class="small">${fechaHora(t.fecha_recepcion)}<div class="text-muted">${esc(usuario(t.recibido_por))}</div></td>
        <td class="small">${esc([t.observaciones, t.obs_recepcion].filter(Boolean).join(' · '))}</td>
        <td class="text-nowrap">${puedeRecibir(t) ? '' : botones(t)}</td></tr>`).join('')
        || '<tr><td colspan="9" class="text-muted">Sin traslados.</td></tr>';
}

function enviarTraslado(e) {
    e.preventDefault();
    const datos = {
        p_origen: $('trasladoOrigen').value, p_destino: $('trasladoDestino').value, p_producto: $('trasladoProducto').value,
        p_cantidad: num($('trasladoCantidad').value), p_fecha: $('trasladoFecha').value, p_observaciones: $('trasladoObs').value.trim() || null,
    };
    const disponible = num($('trasladoSaldo').dataset.saldo);
    if (datos.p_cantidad > disponible && !confirm(`${datos.p_origen} tiene ${fmt(disponible)} disponibles de ${datos.p_producto} y va a enviar ${fmt(datos.p_cantidad)}. ¿Enviar de todas formas?`)) return;
    if (!confirm(`¿Enviar ${fmt(datos.p_cantidad)} de ${datos.p_producto} de ${datos.p_origen} a ${datos.p_destino}?`)) return;
    run(async () => {
        const t = unico(ok(await sb.rpc('enviar_traslado', datos)));
        showAlert(`Traslado #${t.id} enviado: ${fmt(t.cantidad)} de ${t.producto} a ${t.destino}. Queda en tránsito hasta que lo reciban.`, 'success');
        $('trasladoCantidad').value = ''; $('trasladoObs').value = '';
        loadTraslados();
    });
}

function recibirTraslado(id) {
    const t = trasladosFilas.find(x => x.id === id);
    if (!confirm(`¿Confirmar que ${t.destino} recibió ${fmt(t.cantidad)} de ${t.producto} enviados por ${t.origen}?`)) return;
    const obs = prompt('Observación de la recepción (opcional):', '');
    if (obs === null) return;
    run(async () => {
        ok(await sb.rpc('recibir_traslado', { p_id: id, p_observaciones: obs || null }));
        showAlert(`Traslado #${id} recibido: ${fmt(t.cantidad)} de ${t.producto} ingresaron a ${t.destino}.`, 'success');
        loadTraslados();
    });
}

function anularTraslado(id) {
    const t = trasladosFilas.find(x => x.id === id);
    const motivo = prompt(`Motivo para anular el traslado #${id} (${fmt(t.cantidad)} de ${t.producto}). El inventario vuelve a ${t.origen}:`, '');
    if (motivo === null) return;
    run(async () => {
        ok(await sb.rpc('anular_traslado', { p_id: id, p_motivo: motivo || null }));
        showAlert(`Traslado #${id} anulado; ${fmt(t.cantidad)} de ${t.producto} regresaron a ${t.origen}.`, 'success');
        loadTraslados();
    });
}

function exportTraslados() {
    const e = $('filterTrasladoEstado').value;
    exportarExcel('Traslados', 'Traslados', trasladosFilas.filter(t => !e || t.estado === e).map(t => ({
        'Traslado': t.id, 'Fecha envío': aFecha(t.fecha_envio), 'Origen': t.origen, 'Destino': t.destino,
        'Tipo': t.producto, 'Cantidad': num(t.cantidad), 'Estado': t.estado, 'Enviado por': nombreUsuario(t.enviado_por),
        'Recibido / anulado por': nombreUsuario(t.recibido_por), 'Observaciones': t.observaciones, 'Obs. recepción': t.obs_recepcion,
    })));
}
