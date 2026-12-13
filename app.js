'use strict';
/* ════════════════════════════════════════════════════════════════════
   Panel Metates — panel de la dueña (Fase 1)
   La dueña entra con SU cuenta (Supabase Auth, sin PIN) y SOLO si su
   fila de mt_perfiles dice rol='duena'. Aquí sí se ve el dinero: es
   su panel. Ve el flujo unificado (local + web) en vivo, confirma los
   pedidos web ANTES de que se impriman, controla las estaciones (su
   impresión va registrada como SIMULADO en esta fase) e imprime la
   CUENTA en Caja de verdad desde la PC central (ticket de 80 mm por
   el diálogo de impresión del navegador), abre y cierra el turno y
   ve el corte calculado de la base.
   La CLABE (mt_negocio_privado) jamás se lee desde aquí.
   ════════════════════════════════════════════════════════════════════ */

const $ = (id) => document.getElementById(id);
const PANTALLAS = ['pantalla-config', 'pantalla-login', 'pantalla-aviso', 'pantalla-app'];

function mostrar(id) {
  PANTALLAS.forEach((p) => $(p).classList.toggle('oculta', p !== id));
  window.scrollTo(0, 0);
}
function aviso(titulo, texto, reintentar) {
  $('aviso-titulo').textContent = titulo;
  $('aviso-texto').textContent = texto;
  $('btn-aviso-reintentar').classList.toggle('oculta', !reintentar);
  mostrar('pantalla-aviso');
}
function errorHumano(err) {
  if (!err) return 'Algo salió mal. Intenta de nuevo.';
  const m = (err.message || '').toLowerCase();
  if (m.includes('invalid login')) return 'Usuario o contraseña incorrectos.';
  if (m.includes('email not confirmed')) return 'Tu usuario aún no está confirmado.';
  if (m.includes('network') || m.includes('fetch')) return 'Sin conexión. Revisa el internet.';
  return err.message || 'Algo salió mal. Intenta de nuevo.';
}
const dinero = (n) => Number(n || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const hora = (ts) => new Date(ts).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

const ESTADOS = {
  recibida: 'Recibida', confirmada: 'Confirmada', en_cocina: 'En cocina',
  lista: 'Lista', cobrada: 'Cobrada', cancelada: 'Cancelada',
};
const PAGO_ESTADOS = {
  sin_cobro: 'Sin cobro', cobro_generado: 'Cobro generado',
  pagado_confirmado: 'Pagado confirmado', pago_al_recibir: 'Pago al recibir',
  excepcion: 'Excepción de pago',
};

/* ── Configuración y cliente ─────────────────────────────── */
const cfg = window.MT_CONFIG || {};
const FALTA_KEY = !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY === 'PEGA_AQUI_LA_ANON_KEY';
let sb = null;
if (!FALTA_KEY && window.supabase) {
  sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
}

/* ── Estado ──────────────────────────────────────────────── */
const E = {
  user: null,
  perfil: null,          // fila de mt_perfiles (rol duena)
  negocio: null,         // fila de mt_negocio (para el ticket)
  turno: null,           // turno abierto (mt_turnos) o null
  sesiones: [],          // sesiones activas del turno
  perfiles: {},          // id -> fila mt_perfiles (nombres)
  estaciones: [],        // filas mt_estaciones ordenadas
  estacionesMap: {},     // id -> fila
  modos: {},             // mt_configuracion 'modos_simulados'
  productos: {},         // id -> producto (para resumir elecciones)
  flujo: [],             // filas de mt_v_panel_flujo del turno/día
  impresiones: {},       // comanda_id -> [filas mt_impresiones]
  detalleId: null,
  canal: null,
  recargaTimer: null,
};

/* ── Arranque ────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', async () => {
  registrarSW();
  prepararInstalacion();
  if (FALTA_KEY || !sb) { mostrar('pantalla-config'); return; }
  cablearBotones();
  const { data } = await sb.auth.getSession();
  if (data.session) { E.user = data.session.user; await entrar(); }
  else mostrar('pantalla-login');
  sb.auth.onAuthStateChange(async (_ev, session) => {
    if (!session) { E.user = null; mostrar('pantalla-login'); }
  });
});

function cablearBotones() {
  $('form-login').addEventListener('submit', login);
  $('btn-aviso-salir').addEventListener('click', salir);
  $('btn-salir').addEventListener('click', salir);
  $('btn-aviso-reintentar').addEventListener('click', () => entrar());
  $('btn-refrescar').addEventListener('click', () => cargarTodo());
  $('btn-abrir-turno').addEventListener('click', abrirTurno);
  $('btn-cerrar-turno').addEventListener('click', cerrarTurno);
  $('tab-flujo').addEventListener('click', () => cambiarVista('flujo'));
  $('tab-estaciones').addEventListener('click', () => cambiarVista('estaciones'));
  $('tab-corte').addEventListener('click', () => cambiarVista('corte'));
  $('det-cerrar').addEventListener('click', cerrarDetalle);
  $('detalle-fondo').addEventListener('click', cerrarDetalle);
  $('btn-confirmar-web').addEventListener('click', confirmarWeb);
  $('btn-imprimir-cuenta').addEventListener('click', imprimirCuenta);
  $('btn-cobrar').addEventListener('click', cobrarComanda);
  $('btn-cancelar-comanda').addEventListener('click', cancelarComanda);
}

function cambiarVista(v) {
  ['flujo', 'estaciones', 'corte'].forEach((x) => {
    $('vista-' + x).classList.toggle('oculta', x !== v);
    $('tab-' + x).classList.toggle('activa', x === v);
  });
  if (v === 'corte') pintarCorte();
  if (v === 'estaciones') pintarEstaciones();
}

/* ── Login y rol ─────────────────────────────────────────── */
/* La pantalla pide solo el USUARIO, sin correo visible. La app arma
   sola el identificador interno de Supabase Auth: minúsculas, sin
   espacios, y si no trae «@» le agrega «@metates.app». Si la persona
   escribe el identificador completo con @, se usa tal cual. */
function identificadorInterno(valor) {
  const limpio = String(valor || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!limpio) return '';
  return limpio.includes('@') ? limpio : limpio + '@metates.app';
}
async function login(ev) {
  ev.preventDefault();
  const btn = $('btn-login');
  const err = $('login-error');
  err.classList.add('oculta');
  btn.disabled = true; btn.textContent = 'Entrando…';
  const { data, error } = await sb.auth.signInWithPassword({
    email: identificadorInterno($('login-usuario').value),
    password: $('login-clave').value,
  });
  btn.disabled = false; btn.textContent = 'Entrar al panel';
  if (error) { err.textContent = errorHumano(error); err.classList.remove('oculta'); return; }
  E.user = data.user;
  await entrar();
}

async function salir() {
  try { await sb.auth.signOut(); } catch (_) {}
  E.user = null; E.perfil = null;
  mostrar('pantalla-login');
}

async function entrar() {
  const { data: perfil, error } = await sb
    .from('mt_perfiles').select('*').eq('id', E.user.id).maybeSingle();
  if (error) { aviso('No se pudo revisar tu cuenta', errorHumano(error), true); return; }
  if (!perfil) {
    aviso('Cuenta sin registrar',
      'Esta cuenta existe, pero no tiene perfil en el sistema de Metates. La dueña debe registrarla en mt_perfiles para poder entrar.', false);
    return;
  }
  if (!perfil.activa) {
    aviso('Cuenta desactivada', 'Tu cuenta está marcada como inactiva. Avisa a Miguel para reactivarla.', false);
    return;
  }
  if (perfil.rol !== 'duena') {
    aviso('Este es el panel de la dueña',
      'Tu cuenta es de mesera: tu pantalla es la app «Mesera Metates», con tu propio link. Este panel es otro despliegue, solo para la dueña.', false);
    return;
  }
  E.perfil = perfil;
  $('barra-nombre').textContent = 'Panel Metates · ' + perfil.nombre;
  mostrar('pantalla-app');
  await cargarTodo();
  suscribirRealtime();
}

/* ── Carga general ───────────────────────────────────────── */
async function cargarTodo() {
  await Promise.all([cargarTurno(), cargarCatalogos()]);
  await cargarFlujo();
  pintarTurno();
  pintarFlujo();
  pintarEstaciones();
  pintarCorte();
}

async function cargarTurno() {
  const { data } = await sb.from('mt_turnos').select('*')
    .eq('estado', 'abierto').order('apertura', { ascending: false }).limit(1);
  E.turno = (data && data[0]) || null;
  E.sesiones = [];
  if (E.turno) {
    const { data: ses } = await sb.from('mt_sesiones').select('*')
      .eq('turno_id', E.turno.id).is('salida', null).order('entrada');
    E.sesiones = ses || [];
  }
}

async function cargarCatalogos() {
  const [per, est, conf, prod, neg] = await Promise.all([
    sb.from('mt_perfiles').select('*'),
    sb.from('mt_estaciones').select('*').order('orden'),
    sb.from('mt_configuracion').select('*').eq('clave', 'modos_simulados').maybeSingle(),
    sb.from('mt_menu_productos').select('id, gramatica'),
    sb.from('mt_negocio').select('*').eq('id', 1).maybeSingle(),
  ]);
  E.negocio = neg.data || null;
  E.perfiles = {};
  (per.data || []).forEach((p) => { E.perfiles[p.id] = p; });
  E.estaciones = est.data || [];
  E.estacionesMap = {};
  E.estaciones.forEach((s) => { E.estacionesMap[s.id] = s; });
  E.modos = (conf.data && conf.data.valor) || {};
  E.productos = {};
  (prod.data || []).forEach((p) => { E.productos[p.id] = p; });
}

async function cargarFlujo() {
  // La vista no trae turno_id: el alcance del turno se marca por su
  // hora de apertura (ninguna comanda del turno puede nacer antes).
  let q = sb.from('mt_v_panel_flujo').select('*').order('creada_en', { ascending: false }).limit(200);
  if (E.turno) q = q.gte('creada_en', E.turno.apertura);
  else {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    q = q.gte('creada_en', hoy.toISOString());
  }
  const { data } = await q;
  E.flujo = data || [];
  E.impresiones = {};
  if (E.flujo.length) {
    const ids = E.flujo.map((c) => c.id);
    const { data: imp } = await sb.from('mt_impresiones').select('*').in('comanda_id', ids);
    (imp || []).forEach((f) => {
      (E.impresiones[f.comanda_id] = E.impresiones[f.comanda_id] || []).push(f);
    });
    // El panel es quien escribe las impresiones: a cada comanda que ya
    // puede imprimirse (local, o web CONFIRMADA) le crea sus renglones
    // por estación si todavía no los tiene.
    for (const c of E.flujo) {
      if (c.estado === 'cancelada') continue;
      if (c.origen === 'web' && !c.confirmada_en) continue;  // sin confirmación NO se imprime
      await asegurarImpresiones(c);
    }
  }
}

/* Crea los renglones de mt_impresiones (uno por estación destino de
   las partidas) si faltan. Estado inicial según el modo de la
   estación: simulada (hay registro, no papel) o pendiente (real). */
async function asegurarImpresiones(comanda) {
  const existentes = new Set(
    (E.impresiones[comanda.id] || []).filter((f) => !f.es_cuenta).map((f) => f.estacion)
  );
  const { data: items } = await sb.from('mt_comanda_items')
    .select('estacion_destino').eq('comanda_id', comanda.id);
  const destinos = [...new Set((items || []).map((i) => i.estacion_destino))];
  for (const est of destinos) {
    if (existentes.has(est)) continue;
    const fila = {
      comanda_id: comanda.id, estacion: est, es_cuenta: false,
      estado: E.modos[est] === false ? 'pendiente' : 'simulada', veces: 1,
    };
    const { error } = await sb.from('mt_impresiones').insert(fila);
    if (!error) {
      (E.impresiones[comanda.id] = E.impresiones[comanda.id] || []).push(fila);
    }
    // Si choca con el índice único (otro panel ya lo creó), no pasa nada.
  }
}

/* ── Turno: pintar, abrir, cerrar ────────────────────────── */
function pintarTurno() {
  const t = E.turno;
  $('btn-abrir-turno').classList.toggle('oculta', !!t);
  $('btn-cerrar-turno').classList.toggle('oculta', !t);
  if (t) {
    $('turno-estado').textContent = 'Turno abierto';
    $('turno-detalle').textContent = 'desde las ' + hora(t.apertura) +
      (t.abierto_por && E.perfiles[t.abierto_por] ? ' · lo abrió ' + E.perfiles[t.abierto_por].nombre : '');
    $('barra-detalle').textContent = 'Turno abierto · ' + E.flujo.length + ' comanda(s)';
  } else {
    $('turno-estado').textContent = 'Sin turno abierto';
    $('turno-detalle').textContent = 'Abre el turno para que las meseras puedan iniciar su sesión.';
    $('barra-detalle').textContent = 'Sin turno abierto';
  }
  const caja = $('sesiones-activas');
  caja.innerHTML = '';
  E.sesiones.forEach((s) => {
    const chip = document.createElement('span');
    chip.className = 'sesion-chip';
    const nombre = (E.perfiles[s.mesera_id] || {}).nombre || 'Mesera';
    const est = (E.estacionesMap[s.estacion] || {}).nombre || s.estacion;
    chip.textContent = '👩‍🍳 ' + nombre + ' · ' + est + ' · desde ' + hora(s.entrada);
    caja.appendChild(chip);
  });
  if (t && !E.sesiones.length) {
    const chip = document.createElement('span');
    chip.className = 'sesion-chip';
    chip.textContent = 'Sin sesiones de mesera todavía';
    caja.appendChild(chip);
  }
}

async function abrirTurno() {
  const err = $('turno-error'); err.classList.add('oculta');
  const { error } = await sb.from('mt_turnos').insert({ abierto_por: E.perfil.id });
  if (error) { err.textContent = errorHumano(error); err.classList.remove('oculta'); return; }
  await cargarTodo();
}

async function cerrarTurno() {
  if (!E.turno) return;
  if (!window.confirm('¿Cerrar el turno? Las meseras ya no podrán levantar comandas del local hasta que se abra otro.')) return;
  const err = $('turno-error'); err.classList.add('oculta');
  const { error } = await sb.from('mt_turnos')
    .update({ estado: 'cerrado', cierre: new Date().toISOString() })
    .eq('id', E.turno.id);
  if (error) { err.textContent = errorHumano(error); err.classList.remove('oculta'); return; }
  await cargarTodo();
}

/* ── Flujo de comandas ───────────────────────────────────── */
function pintarFlujo() {
  const sinConfirmar = E.flujo.filter((c) => c.origen === 'web' && !c.confirmada_en && c.estado !== 'cancelada');
  $('alerta-web').classList.toggle('oculta', !sinConfirmar.length);
  $('alerta-web-num').textContent = sinConfirmar.length;

  const lista = $('flujo-lista');
  lista.innerHTML = '';
  $('flujo-vacio').classList.toggle('oculta', !!E.flujo.length);
  if (!E.turno && !E.flujo.length) {
    $('flujo-vacio').textContent = 'Sin turno abierto y sin comandas de hoy.';
  } else {
    $('flujo-vacio').textContent = 'Todavía no hay comandas en este turno.';
  }

  E.flujo.forEach((c) => lista.appendChild(tarjetaComanda(c)));
}

function tarjetaComanda(c) {
  const btn = document.createElement('button');
  btn.className = 'cmd' + (c.origen === 'web' && !c.confirmada_en && c.estado !== 'cancelada' ? ' web-sin-confirmar' : '');

  const cabeza = document.createElement('div');
  cabeza.className = 'cmd-cabeza';
  const folio = document.createElement('span');
  folio.className = 'cmd-folio';
  folio.textContent = 'Folio ' + (c.folio || '—');
  cabeza.appendChild(folio);
  const origen = document.createElement('span');
  origen.className = 'chip ' + (c.origen === 'web' ? 'chip-origen-web' : 'chip-origen-local');
  origen.textContent = c.origen === 'web' ? '🌐 Página web' : '🏠 Local';
  cabeza.appendChild(origen);
  const estado = document.createElement('span');
  estado.className = 'chip chip-estado';
  estado.textContent = ESTADOS[c.estado] || c.estado;
  cabeza.appendChild(estado);
  if (c.origen === 'web' && !c.confirmada_en && c.estado !== 'cancelada') {
    const espera = document.createElement('span');
    espera.className = 'chip chip-espera';
    espera.textContent = '⏳ Esperando tu confirmación';
    cabeza.appendChild(espera);
  }
  btn.appendChild(cabeza);

  const meta = document.createElement('div');
  meta.className = 'cmd-meta';
  const partes = [hora(c.creada_en)];
  if (c.origen === 'local') {
    if (c.mesa) partes.push('Mesa ' + c.mesa);
    if (c.mesera_nombre) partes.push(c.mesera_nombre);
  } else {
    const cl = c.cliente || {};
    if (cl.nombre) partes.push(cl.nombre);
    partes.push(c.tipo_entrega === 'domicilio' ? 'A domicilio' : 'Para recoger');
  }
  meta.textContent = partes.join(' · ');
  btn.appendChild(meta);

  const pie = document.createElement('div');
  pie.className = 'cmd-pie';
  if (c.pago_estado) {
    const pago = document.createElement('span');
    pago.className = 'chip chip-pago';
    pago.textContent = '💳 ' + (PAGO_ESTADOS[c.pago_estado] || c.pago_estado) +
      (c.pago_metodo ? ' · ' + c.pago_metodo : '');
    pie.appendChild(pago);
  }
  (E.impresiones[c.id] || []).filter((f) => !f.es_cuenta).forEach((f) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const nombre = (E.estacionesMap[f.estacion] || {}).nombre || f.estacion;
    chip.textContent = '🖨️ ' + nombre + ': ' + f.estado;
    pie.appendChild(chip);
  });
  const total = document.createElement('span');
  total.className = 'cmd-total';
  total.textContent = dinero(c.total);
  pie.appendChild(total);
  btn.appendChild(pie);

  btn.addEventListener('click', () => abrirDetalle(c.id));
  return btn;
}

/* ── Detalle de comanda ──────────────────────────────────── */
function cerrarDetalle() {
  E.detalleId = null;
  $('detalle').classList.add('oculta');
}

async function abrirDetalle(id) {
  E.detalleId = id;
  const c = E.flujo.find((x) => x.id === id);
  if (!c) return;
  $('det-error').classList.add('oculta');
  $('det-folio').textContent = 'Folio ' + (c.folio || '—');

  const meta = [ESTADOS[c.estado] || c.estado, hora(c.creada_en),
    c.origen === 'web' ? 'Pedido de la página web' : 'Comanda del local'];
  if (c.origen === 'local') {
    if (c.mesa) meta.push('Mesa ' + c.mesa);
    if (c.mesera_nombre) meta.push('Mesera: ' + c.mesera_nombre);
  }
  if (c.confirmada_en) meta.push('Confirmada por la dueña a las ' + hora(c.confirmada_en));
  $('det-meta').textContent = meta.join(' · ');

  const cl = c.cliente || {};
  const hayCliente = c.origen === 'web' && (cl.nombre || cl.telefono || cl.direccion);
  $('det-cliente').classList.toggle('oculta', !hayCliente);
  if (hayCliente) {
    $('det-cliente').textContent = [
      cl.nombre, cl.telefono,
      c.tipo_entrega === 'domicilio' ? ('Entrega a domicilio: ' + (cl.direccion || '')) : 'Para recoger',
      cl.referencia ? 'Referencia: ' + cl.referencia : '',
    ].filter(Boolean).join(' · ');
  }

  // Partidas
  const ul = $('det-items');
  ul.innerHTML = '';
  const { data: items } = await sb.from('mt_comanda_items').select('*')
    .eq('comanda_id', id).order('id');
  (items || []).forEach((i) => {
    const li = document.createElement('li');
    const imp = document.createElement('span');
    imp.className = 'di-importe';
    imp.textContent = dinero(i.importe);
    li.appendChild(imp);
    const titulo = document.createElement('div');
    titulo.textContent = i.qty + ' × ' + i.nombre;
    li.appendChild(titulo);
    const prod = E.productos[i.producto_id];
    const res = prod ? resumenElecciones(prod, i.elecciones || {}) : '';
    const det = [res,
      ((E.estacionesMap[i.estacion_destino] || {}).nombre || i.estacion_destino)].filter(Boolean).join(' · ');
    if (det) {
      const d = document.createElement('div');
      d.className = 'di-detalle';
      d.textContent = det;
      li.appendChild(d);
    }
    if (i.para_quien) {
      const q = document.createElement('div');
      q.className = 'di-quien';
      q.textContent = 'Para: ' + i.para_quien;
      li.appendChild(q);
    }
    if (i.nota) {
      const n = document.createElement('div');
      n.className = 'di-detalle';
      n.textContent = 'Nota: ' + i.nota;
      li.appendChild(n);
    }
    ul.appendChild(li);
  });
  if (!items || !items.length) {
    const li = document.createElement('li');
    li.textContent = 'Sin partidas registradas.';
    ul.appendChild(li);
  }

  $('det-nota').classList.toggle('oculta', !c.nota);
  if (c.nota) $('det-nota').textContent = 'Nota de la comanda: ' + c.nota;
  $('det-total').textContent = dinero(c.total);

  pintarImpresionesDetalle(c);
  await pintarPagoDetalle(c);
  pintarAccionesDetalle(c);
  $('detalle').classList.remove('oculta');
}

function pintarImpresionesDetalle(c) {
  const ul = $('det-impresiones');
  ul.innerHTML = '';
  const filas = E.impresiones[c.id] || [];
  if (!filas.length) {
    const li = document.createElement('li');
    li.textContent = c.origen === 'web' && !c.confirmada_en
      ? 'Todavía no se imprime: falta tu confirmación.'
      : 'Sin impresiones registradas todavía.';
    ul.appendChild(li);
    return;
  }
  filas.forEach((f) => {
    const li = document.createElement('li');
    const nombre = f.es_cuenta ? 'Cuenta (Caja)' :
      ((E.estacionesMap[f.estacion] || {}).nombre || f.estacion);
    li.textContent = '🖨️ ' + nombre + ': ' + f.estado + (f.veces > 1 ? ' · ' + f.veces + ' veces' : '');
    if (f.estado === 'simulada') {
      const chip = document.createElement('span');
      chip.className = 'chip chip-simulado';
      chip.textContent = 'SIMULADO';
      li.appendChild(document.createTextNode(' '));
      li.appendChild(chip);
    }
    ul.appendChild(li);
  });
}

async function pintarPagoDetalle(c) {
  const caja = $('det-pago');
  const { data: pagos } = await sb.from('mt_pagos').select('*')
    .eq('comanda_id', c.id).order('creada_en', { ascending: false });
  if (!pagos || !pagos.length) {
    caja.textContent = 'Sin registro de pago. En esta fase el cobro se hace en caja como siempre; el pago CoDi llega en una fase posterior.';
    return;
  }
  caja.innerHTML = '';
  pagos.forEach((p) => {
    const linea = document.createElement('div');
    linea.textContent = (PAGO_ESTADOS[p.estado] || p.estado) + ' · ' + p.metodo + ' · ' +
      dinero(p.monto) + ' · referencia ' + p.referencia +
      (p.confirmado_en ? ' · confirmado a las ' + hora(p.confirmado_en) : '');
    caja.appendChild(linea);
  });
}

function pintarAccionesDetalle(c) {
  const cerrada = c.estado === 'cobrada' || c.estado === 'cancelada';
  $('btn-confirmar-web').classList.toggle('oculta',
    !(c.origen === 'web' && !c.confirmada_en && !cerrada));
  $('btn-imprimir-cuenta').classList.toggle('oculta',
    !(!cerrada && (c.origen === 'local' || c.confirmada_en)));
  $('btn-cobrar').classList.toggle('oculta',
    !(!cerrada && (c.origen === 'local' || c.confirmada_en)));
  $('btn-cancelar-comanda').classList.toggle('oculta', cerrada);
}

function detalleError(msg) {
  const e = $('det-error');
  e.textContent = msg;
  e.classList.remove('oculta');
}

async function bitacora(tipo, detalle) {
  try {
    await sb.from('mt_bitacora').insert({ actor: E.perfil.id, tipo, detalle });
  } catch (_) { /* la bitácora nunca bloquea la operación */ }
}

/* Confirmar un pedido web: el mecanismo del esquema es registrar
   confirmada_por + confirmada_en en mt_comandas y pasar el estado a
   'confirmada' (la regla de la base lo exige así). Recién con eso la
   comanda entra al flujo de impresión. */
async function confirmarWeb() {
  const c = E.flujo.find((x) => x.id === E.detalleId);
  if (!c) return;
  const btn = $('btn-confirmar-web');
  btn.disabled = true; btn.textContent = 'Confirmando…';
  const { data, error } = await sb.from('mt_comandas')
    .update({
      estado: 'confirmada',
      confirmada_por: E.perfil.id,
      confirmada_en: new Date().toISOString(),
    })
    .eq('id', c.id).eq('origen', 'web').is('confirmada_en', null)
    .select();
  btn.disabled = false; btn.textContent = '✓ Confirmar e imprimir';
  if (error) { detalleError(errorHumano(error)); return; }
  if (!data || !data.length) { detalleError('Este pedido ya estaba confirmado.'); }
  await bitacora('confirmacion_web', { comanda_id: c.id, folio: c.folio });
  await cargarTodo();
  await abrirDetalle(c.id);
}

/* Imprimir la CUENTA en Caja: impresión REAL desde la PC central.
   Se arma el ticket de 80 mm con los datos reales de la comanda y se
   dispara el diálogo de impresión del navegador (window.print): sale
   en la impresora que la PC tenga conectada (USB o Bluetooth a nivel
   sistema). El renglón es_cuenta de mt_impresiones se registra igual,
   con estado 'impresa'. Distinto a las estaciones de cocina, que en
   esta fase solo se registran como SIMULADO. */
async function imprimirCuenta() {
  const c = E.flujo.find((x) => x.id === E.detalleId);
  if (!c) return;
  const btn = $('btn-imprimir-cuenta');
  btn.disabled = true;
  const { data: items, error: errItems } = await sb.from('mt_comanda_items')
    .select('*').eq('comanda_id', c.id).order('id');
  if (errItems) { btn.disabled = false; detalleError(errorHumano(errItems)); return; }

  armarTicket(c, items || []);
  window.print();

  const previa = (E.impresiones[c.id] || []).find((f) => f.es_cuenta);
  let error = null;
  if (previa) {
    ({ error } = await sb.from('mt_impresiones')
      .update({ estado: 'impresa', veces: (previa.veces || 0) + 1, actualizado_en: new Date().toISOString() })
      .eq('id', previa.id));
  } else {
    ({ error } = await sb.from('mt_impresiones')
      .insert({ comanda_id: c.id, estacion: 'caja', es_cuenta: true, estado: 'impresa', veces: 1 }));
  }
  btn.disabled = false;
  if (error) { detalleError(errorHumano(error)); return; }
  await bitacora('impresion_cuenta', { comanda_id: c.id, folio: c.folio, via: 'pc_central' });
  await cargarTodo();
  await abrirDetalle(c.id);
}

/* Arma el ticket de la cuenta con los datos reales de la comanda. */
function armarTicket(c, items) {
  const neg = E.negocio || {};
  $('tk-negocio').textContent = neg.nombre || 'Taquería Los Metates';
  $('tk-direccion').textContent = neg.direccion || '';
  $('tk-telefono').textContent = neg.telefono ? 'Tel. ' + neg.telefono : '';

  const meta = ['Folio: ' + (c.folio || '—'),
    new Date(c.creada_en).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })];
  if (c.origen === 'local') {
    if (c.mesa) meta.push('Mesa: ' + c.mesa);
    if (c.mesera_nombre) meta.push('Mesera: ' + c.mesera_nombre);
  } else {
    const cl = c.cliente || {};
    meta.push(c.tipo_entrega === 'domicilio' ? 'Entrega: a domicilio' : 'Entrega: para recoger');
    if (cl.nombre) meta.push('Cliente: ' + cl.nombre);
  }
  $('tk-meta').textContent = meta.join('\n');
  $('tk-meta').style.whiteSpace = 'pre-line';

  const tbody = $('tk-items');
  tbody.innerHTML = '';
  items.forEach((i) => {
    const tr = document.createElement('tr');
    const tdCant = document.createElement('td');
    tdCant.className = 'cant';
    tdCant.textContent = i.qty + ' ×';
    const tdNom = document.createElement('td');
    tdNom.textContent = i.nombre;
    const prod = E.productos[i.producto_id];
    const res = prod ? resumenElecciones(prod, i.elecciones || {}) : '';
    if (res || i.para_quien) {
      const det = document.createElement('div');
      det.className = 'tk-det';
      det.textContent = [res, i.para_quien ? 'Para: ' + i.para_quien : ''].filter(Boolean).join(' · ');
      tdNom.appendChild(det);
    }
    const tdImp = document.createElement('td');
    tdImp.className = 'imp';
    tdImp.textContent = dinero(i.importe);
    tr.appendChild(tdCant); tr.appendChild(tdNom); tr.appendChild(tdImp);
    tbody.appendChild(tr);
  });

  $('tk-nota').textContent = c.nota ? 'Nota: ' + c.nota : '';
  $('tk-total').textContent = dinero(c.total);
}

async function cobrarComanda() {
  const c = E.flujo.find((x) => x.id === E.detalleId);
  if (!c) return;
  const { error } = await sb.from('mt_comandas')
    .update({ estado: 'cobrada', cobrada_en: new Date().toISOString() })
    .eq('id', c.id);
  if (error) { detalleError(errorHumano(error)); return; }
  await bitacora('cobro', { comanda_id: c.id, folio: c.folio, total: c.total });
  await cargarTodo();
  cerrarDetalle();
}

async function cancelarComanda() {
  const c = E.flujo.find((x) => x.id === E.detalleId);
  if (!c) return;
  if (!window.confirm('¿Cancelar la comanda ' + (c.folio || '') + '? Queda registrada como cancelada.')) return;
  const { error } = await sb.from('mt_comandas')
    .update({ estado: 'cancelada' }).eq('id', c.id);
  if (error) { detalleError(errorHumano(error)); return; }
  await bitacora('cancelacion', { comanda_id: c.id, folio: c.folio });
  await cargarTodo();
  cerrarDetalle();
}

/* ── Estaciones ──────────────────────────────────────────── */
function pintarEstaciones() {
  const lista = $('estaciones-lista');
  if (!lista) return;
  lista.innerHTML = '';
  E.estaciones.forEach((s) => {
    const tarjeta = document.createElement('div');
    tarjeta.className = 'est' + (s.activa ? '' : ' apagada');

    const cabeza = document.createElement('div');
    cabeza.className = 'est-cabeza';
    const nombre = document.createElement('strong');
    nombre.textContent = '🖨️ ' + s.nombre;
    cabeza.appendChild(nombre);
    if (s.desvio_a) {
      const desv = document.createElement('span');
      desv.className = 'chip';
      desv.textContent = 'Si se apaga, desvía a ' + ((E.estacionesMap[s.desvio_a] || {}).nombre || s.desvio_a);
      cabeza.appendChild(desv);
    }
    tarjeta.appendChild(cabeza);

    // Conteo de impresiones de las comandas en pantalla, por estado
    let sim = 0, pen = 0, imp = 0;
    Object.values(E.impresiones).flat().forEach((f) => {
      if (f.estacion !== s.id || f.es_cuenta) return;
      if (f.estado === 'simulada') sim++;
      else if (f.estado === 'pendiente') pen++;
      else if (f.estado === 'impresa') imp++;
    });
    const conteo = document.createElement('p');
    conteo.className = 'nota';
    conteo.textContent = 'En este turno: ' + sim + ' simulada(s), ' + pen + ' pendiente(s), ' + imp + ' impresa(s).';
    tarjeta.appendChild(conteo);

    const filaActiva = document.createElement('div');
    filaActiva.className = 'est-fila';
    const rotA = document.createElement('span');
    rotA.textContent = 'Estación';
    const btnA = document.createElement('button');
    btnA.className = 'interruptor' + (s.activa ? ' encendido' : '');
    btnA.textContent = s.activa ? 'Encendida' : 'Apagada';
    btnA.addEventListener('click', () => cambiarEstacionActiva(s));
    filaActiva.appendChild(rotA); filaActiva.appendChild(btnA);
    tarjeta.appendChild(filaActiva);

    const filaModo = document.createElement('div');
    filaModo.className = 'est-fila';
    const rotM = document.createElement('span');
    rotM.textContent = 'Modo de impresión';
    const simulada = E.modos[s.id] !== false;
    const btnM = document.createElement('button');
    btnM.className = 'interruptor' + (simulada ? ' sim' : '');
    btnM.textContent = simulada ? 'SIMULADO' : 'Real';
    btnM.addEventListener('click', () => cambiarModoEstacion(s));
    filaModo.appendChild(rotM); filaModo.appendChild(btnM);
    tarjeta.appendChild(filaModo);

    lista.appendChild(tarjeta);
  });
}

async function cambiarEstacionActiva(s) {
  const { error } = await sb.from('mt_estaciones')
    .update({ activa: !s.activa }).eq('id', s.id);
  if (error) { window.alert(errorHumano(error)); return; }
  await bitacora('estacion_' + (!s.activa ? 'encendida' : 'apagada'), { estacion: s.id });
  await cargarTodo();
}

async function cambiarModoEstacion(s) {
  const nuevo = Object.assign({}, E.modos);
  nuevo[s.id] = E.modos[s.id] === false ? true : false;
  if (nuevo[s.id] === false &&
      !window.confirm('Poner ' + s.nombre + ' en modo REAL: sus impresiones nuevas quedarán «pendientes» porque todavía no hay impresora física conectada en esta fase. ¿Seguir?')) return;
  const { error } = await sb.from('mt_configuracion')
    .update({ valor: nuevo }).eq('clave', 'modos_simulados');
  if (error) { window.alert(errorHumano(error)); return; }
  E.modos = nuevo;
  await bitacora('estacion_modo', { estacion: s.id, simulado: nuevo[s.id] });
  pintarEstaciones();
}

/* ── Corte del turno (solo lectura) ──────────────────────── */
function pintarCorte() {
  const cuerpo = $('corte-cuerpo');
  if (!cuerpo) return;
  cuerpo.innerHTML = '';
  if (!E.turno) {
    const p = document.createElement('p');
    p.className = 'nota';
    p.textContent = 'No hay turno abierto: el corte se calcula sobre el turno en curso.';
    cuerpo.appendChild(p);
    return;
  }
  const validas = E.flujo.filter((c) => c.estado !== 'cancelada');
  const suma = (arr) => arr.reduce((a, c) => a + Number(c.total || 0), 0);
  const total = suma(validas);
  const local = suma(validas.filter((c) => c.origen === 'local'));
  const web = suma(validas.filter((c) => c.origen === 'web'));
  const cobrado = suma(validas.filter((c) => c.estado === 'cobrada'));
  const tarjetas = [
    ['Total del turno', dinero(total)],
    ['Del local', dinero(local)],
    ['De la página web', dinero(web)],
    ['Ya cobrado', dinero(cobrado)],
    ['Por cobrar', dinero(total - cobrado)],
    ['Comandas', String(validas.length)],
  ];
  const grid = document.createElement('div');
  grid.className = 'corte-tarjetas';
  tarjetas.forEach(([rotulo, monto]) => {
    const t = document.createElement('div');
    t.className = 'corte-tarjeta';
    const m = document.createElement('span');
    m.className = 'monto';
    m.textContent = monto;
    const r = document.createElement('span');
    r.className = 'rotulo';
    r.textContent = rotulo;
    t.appendChild(m); t.appendChild(r);
    grid.appendChild(t);
  });
  cuerpo.appendChild(grid);

  // Ventas por mesera (de las comandas del local)
  const porMesera = {};
  validas.filter((c) => c.origen === 'local').forEach((c) => {
    const nombre = c.mesera_nombre || 'Sin nombre';
    porMesera[nombre] = (porMesera[nombre] || 0) + Number(c.total || 0);
  });
  const nombres = Object.keys(porMesera);
  if (nombres.length) {
    const h = document.createElement('h3');
    h.textContent = 'Ventas por mesera';
    cuerpo.appendChild(h);
    const ul = document.createElement('ul');
    ul.className = 'det-lista';
    nombres.sort().forEach((n) => {
      const li = document.createElement('li');
      const imp = document.createElement('span');
      imp.className = 'di-importe';
      imp.textContent = dinero(porMesera[n]);
      li.appendChild(imp);
      li.appendChild(document.createTextNode(n));
      ul.appendChild(li);
    });
    cuerpo.appendChild(ul);
  }
}

/* ── Resumen de elecciones (misma gramática que la mesera) ── */
function opcionesDe(p) {
  return (p && p.gramatica && Array.isArray(p.gramatica.opciones)) ? p.gramatica.opciones : [];
}
function etiqueta(p, clave, v) {
  const op = opcionesDe(p).find((o) => o.clave === clave);
  if (!op) return String(v);
  const val = (op.valores || []).find((x) => x.v === v);
  return val ? val.nombre : String(v);
}
function resumenElecciones(p, sel) {
  const partes = [];
  opcionesDe(p).forEach((op) => {
    const v = sel[op.clave];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) return;
    if (Array.isArray(v)) partes.push(v.map((x) => etiqueta(p, op.clave, x)).join(', '));
    else partes.push(etiqueta(p, op.clave, v));
  });
  return partes.join(' · ');
}

/* ── Realtime: el flujo se mueve solo ────────────────────── */
function recargarSuave() {
  clearTimeout(E.recargaTimer);
  E.recargaTimer = setTimeout(async () => {
    await cargarTodo();
    if (E.detalleId) {
      const sigue = E.flujo.find((x) => x.id === E.detalleId);
      if (sigue) abrirDetalle(E.detalleId);
      else cerrarDetalle();
    }
  }, 400);
}

function suscribirRealtime() {
  if (E.canal) return;
  try {
    E.canal = sb.channel('panel-flujo')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt_comandas' }, recargarSuave)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt_impresiones' }, recargarSuave)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt_pagos' }, recargarSuave)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt_turnos' }, recargarSuave)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mt_sesiones' }, recargarSuave)
      .subscribe();
  } catch (_) { /* el botón Actualizar cubre el refresco manual */ }
}

/* ── PWA: service worker + instalación ───────────────────── */
function registrarSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
let promptInstalar = null;
function prepararInstalacion() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    promptInstalar = e;
    $('btn-instalar').classList.remove('oculta');
  });
  $('btn-instalar').addEventListener('click', async () => {
    if (!promptInstalar) return;
    promptInstalar.prompt();
    await promptInstalar.userChoice;
    promptInstalar = null;
    $('btn-instalar').classList.add('oculta');
  });
}
