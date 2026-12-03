// Conector con la base de datos oficial del IDAE (https://coches.idae.es/base-datos/marca-y-modelo).
//
// El IDAE no ofrece API pública. Este conector reproduce EXACTAMENTE las llamadas que hace la propia página
// (según su HTML y su idae.js, guardados el 02/12/2026):
//   1. GET  /base-datos/marca-y-modelo            -> cookie de sesión + <meta name="_token"> + desplegable de marcas
//   2. POST /ajax {campo:'modelo', id:<marca>}    -> [{id, ds}] modelos de la marca
//   3. POST /ajax {campo:'listado', ciclo:'wltp'|'elec', filtros:<form serializado>, ...parámetros DataTables}
//                                                 -> {data:[[nombre, clasificación, ..., id], ...]}
//   4. POST /ajax {campo:'detalle', id}           -> {titulo, cuerpo(HTML)} con MTMA y «Clasificación por Consumo Relativo»
// Cabeceras como jQuery: X-CSRF-TOKEN, X-Requested-With, cookie de sesión. Respeta robots.txt.
// Lo NO verificado contra el servicio real: el formato exacto del JSON del paso 3 (se parsea de forma defensiva).
// Regla de seguridad: ante CUALQUIER duda devuelve NO_COMPROBADO (nunca NO_APARECE ni una etiqueta supuesta).

export const IDAE_BASE = () => (process.env.IDAE_BASE || 'https://coches.idae.es').replace(/\/$/, '');
const SEARCH_PATH = '/base-datos/marca-y-modelo';
const AJAX_PATH = '/ajax';
const MAX_ROWS = Number(process.env.IDAE_MAX_ROWS || 500);
const MAX_DETAIL = Number(process.env.IDAE_MAX_DETAIL || 10);
const TIMEOUT_MS = Number(process.env.IDAE_TIMEOUT_MS || 12000);
const UA = process.env.IDAE_USER_AGENT || 'OCAmotor-etiquetas/1.0 (consulta puntual y cacheada; configurar IDAE_USER_AGENT con un contacto)';

export class IdaeError extends Error {
  // kind: 'conexion' | 'robots' | 'formato' | 'incompleto' | 'ambiguo'
  constructor(kind, message) { super(message); this.kind = kind; }
}

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const decode = (s) => String(s)
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
export const strip = (h) => decode(String(h ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const num = (x) => { const s = String(x ?? '').replace(/[^\d,.\-]/g, ''); if (!s) return null;
  const n = parseFloat(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : (/^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s)); return Number.isFinite(n) ? n : null; };

async function http(url, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal, redirect: 'follow',
      headers: { 'user-agent': UA, 'accept-language': 'es-ES,es;q=0.9', ...(opts.headers || {}) } });
  } catch (e) {
    throw new IdaeError('conexion', `No se pudo conectar con el IDAE (${e.name === 'AbortError' ? 'tiempo agotado' : e.message}).`);
  } finally { clearTimeout(t); }
}

// ---------- robots.txt ----------
let robotsCache = { at: 0, base: '', rules: [] };
async function allowed(path) {
  const base = IDAE_BASE();
  if (Date.now() - robotsCache.at > 3600e3 || robotsCache.base !== base) {
    const r = await http(base + '/robots.txt', { headers: { accept: 'text/plain' } });
    const rules = [];
    if (r.ok) {
      let applies = false;
      for (const line of (await r.text()).split(/\r?\n/)) {
        const m = line.replace(/#.*/, '').match(/^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/);
        if (!m) continue;
        const k = m[1].toLowerCase();
        if (k === 'user-agent') applies = m[2] === '*';
        else if (applies && k === 'disallow' && m[2]) rules.push(m[2]);
        else if (applies && k === 'allow' && m[2]) rules.push('!' + m[2]);
      }
    } else if (r.status >= 500) throw new IdaeError('conexion', `robots.txt del IDAE respondió ${r.status}.`);
    robotsCache = { at: Date.now(), base, rules };
  }
  let verdict = true, best = -1;
  for (const rule of robotsCache.rules) {
    const neg = rule.startsWith('!'), p = neg ? rule.slice(1) : rule;
    if (path.startsWith(p.replace(/\*.*$/, '')) && p.length > best) { best = p.length; verdict = neg; }
  }
  return verdict;
}

// ---------- sesión (cookies + token CSRF) ----------
export function parsePage(html) {
  const token = (html.match(/<meta[^>]+name=["']_token["'][^>]*content=["']([^"']+)["']/i) || html.match(/<input[^>]+name=["']_token["'][^>]*value=["']([^"']+)["']/i) || [])[1];
  const sel = (html.match(/<select\b[^>]*name=["']marca["'][^>]*>([\s\S]*?)<\/select>/i) || [])[1];
  const marcas = sel ? [...sel.matchAll(/<option\b[^>]*value=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi)]
    .map((o) => ({ id: o[1], text: strip(o[2]) })).filter((o) => o.id) : [];
  const tipo = (html.match(/<input[^>]+name=["']tipo["'][^>]*value=["']([^"']*)["']/i) || [])[1] || 'marca-y-modelo';
  return { token, marcas, tipo };
}

export async function abrirSesion() {
  if (!(await allowed(SEARCH_PATH)) || !(await allowed(AJAX_PATH)))
    throw new IdaeError('robots', 'El robots.txt del IDAE no permite la consulta automática de estas rutas.');
  const r = await http(IDAE_BASE() + SEARCH_PATH, { headers: { accept: 'text/html' } });
  if (!r.ok) throw new IdaeError('conexion', `El IDAE respondió HTTP ${r.status} al abrir el buscador.`);
  const cookies = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const page = parsePage(await r.text());
  if (!page.token) throw new IdaeError('formato', 'No se encuentra el token de seguridad (_token) en la página del IDAE (la web pudo cambiar).');
  if (!page.marcas.length) throw new IdaeError('formato', 'No se encuentra el desplegable de marcas en la página del IDAE (la web pudo cambiar).');
  return { ...page, cookies };
}

export async function ajax(ses, data) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(data)) body.set(k, v);
  const r = await http(IDAE_BASE() + AJAX_PATH, { method: 'POST', body,
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'x-csrf-token': ses.token, 'x-requested-with': 'XMLHttpRequest',
      accept: 'application/json, text/javascript, */*; q=0.01', cookie: ses.cookies, referer: IDAE_BASE() + SEARCH_PATH } });
  if (!r.ok) throw new IdaeError('conexion', `El IDAE respondió HTTP ${r.status} a la consulta interna (${data.campo}).`);
  try { return await r.json(); } catch { throw new IdaeError('formato', `Respuesta no JSON del IDAE en la consulta «${data.campo}».`); }
}

// ---------- listado (DataTables en servidor) ----------
const NCOLS = { wltp: 6, elec: 9 };
export function listadoParams(ses, ciclo, filtros, start = 0, length = MAX_ROWS) {
  const p = { _token: ses.token, campo: 'listado', ciclo, filtros, draw: '1', start: String(start), length: String(length),
    'search[value]': '', 'search[regex]': 'false', 'order[0][column]': '0', 'order[0][dir]': 'asc' };
  for (let i = 0; i < NCOLS[ciclo]; i++) {
    p[`columns[${i}][data]`] = String(i); p[`columns[${i}][name]`] = ''; p[`columns[${i}][searchable]`] = 'true';
    p[`columns[${i}][orderable]`] = i === 1 ? 'false' : 'true'; p[`columns[${i}][search][value]`] = ''; p[`columns[${i}][search][regex]`] = 'false';
  }
  return p;
}

export function letraDe(html) {
  const s = String(html ?? '');
  if (/Sin\s+clasificaci[oó]n/i.test(s) || /\/S\.(?:gif|png|svg)\b/i.test(s)) return 'SIN'; // el IDAE no clasifica a los eléctricos puros
  const m = s.match(/Clasificaci[oó]n:\s*([A-G]\+?)\b/i) || s.match(/\/([A-G])\.(?:gif|png|svg)\b/i) || strip(s).match(/^([A-G]\+?)$/i);
  return m ? m[1].toUpperCase() : null;
}

export function parseListado(json, ciclo) {
  if (!json || !Array.isArray(json.data)) throw new IdaeError('formato', 'El listado del IDAE no tiene el formato esperado (falta «data»).');
  const rows = json.data.map((r) => {
    if (!Array.isArray(r) || r.length < 3) throw new IdaeError('formato', 'Fila de listado del IDAE con formato inesperado.');
    const id = String(r[r.length - 1]).replace(/\D/g, '');
    return { id, ciclo, nombre: strip(r[0]), etiqueta: letraDe(r[1]), n: r.slice(2, -1).map(num), raw: r.slice(2, -1).map(strip) };
  });
  return { rows, total: Number(json.recordsFiltered ?? json.recordsTotal ?? rows.length) };
}

export function parseDetalle(resp) {
  const cuerpo = String(resp?.cuerpo ?? '');
  if (!cuerpo) throw new IdaeError('formato', 'La ficha del IDAE no tiene contenido.');
  const campos = {};
  for (const m of cuerpo.matchAll(/<td[^>]*class=["']titulo["'][^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi)) campos[norm(strip(m[1]))] = { txt: strip(m[2]), raw: m[2] };
  const g = (k) => campos[norm(k)];
  return { nombre: g('Nombre')?.txt ?? null, motorizacion: g('Motorización')?.txt ?? null, mtma: num(g('MTMA')?.txt),
    etiqueta: letraDe(g('Clasificación por Consumo Relativo')?.raw), titulo: strip(resp?.titulo ?? ''),
    datos: ['Autonomía eléctrica', 'Consumo eléctrico', 'Capacidad de batería', 'Consumo medio mixto según ciclo WLTP', 'Emisiones según ciclo WLTP', 'Potencia', 'Cilindrada']
      .map((k) => [k, g(k)?.txt]).filter(([, t]) => t && !/^0([,.]0+)?\s*(cv|kw|km|cm)/i.test(t)), nombreCampos: Object.keys(campos).length };
}

// ---------- coincidencia exacta ----------
// El «Nombre» del IDAE = Marca + Modelo + Versión (comprobado: «BMW 116 31GE» ↔ BMW / 116 / 31GE en la base propia).
export const nombreEsperado = (v) => norm([v.marca, v.modelo, v.version].join(' '));
const casi = (a, b, tol) => a == null || b == null || Math.abs(a - b) <= tol;
// En la base propia muchos consumos eléctricos perdieron la coma decimal (14,9 → 149). Se acepta ×1, ×10 o ×100;
// el resto de datos (nombre, MTMA, autonomía) siguen exigiéndose exactos, así que no se confunden versiones.
const casiEsc = (a, b, tol) => a == null || b == null || [1, 10, 100].some((k) => Math.abs(a * k - b) <= tol * k);

// Devuelve 'exacta' | 'nombre' (mismo nombre pero cifras distintas) | null
export function compara(row, v) {
  if (norm(row.nombre) !== nombreEsperado(v)) return null;
  const [cmin, cmax, emin, emax] = row.n; // ciclo wltp: consumo mín/máx y emisiones mín/máx
  const ok = row.ciclo === 'wltp'
    ? casi(cmin, v.consumo_min, 0.06) && casi(cmax, v.consumo_max, 0.06) && casi(emin, v.co2_min, 0.6) && casi(emax, v.co2_max, 0.6)
    : (row.n.length >= 6
      ? casi(row.n[2], v.mtma, 0.5) && casiEsc(row.n[3], v.consumo_elec, 0.06) && casi(row.n[5], v.autonomia, 1.01)   // MTMA, kWh/100km, autonomía km
      : true);
  return ok ? 'exacta' : 'nombre';
}

// ---------- consulta ----------
export async function consultarIdae(v, { diagnose = false } = {}) {
  const ses = await abrirSesion();
  if (diagnose) {
    const m = ses.marcas.find((o) => norm(o.text) === norm(v?.marca));
    const out = { token: true, cookies: !!ses.cookies, marcas: ses.marcas.length, marca: m || null };
    if (m) {
      const modelos = await ajax(ses, { campo: 'modelo', id: m.id });
      out.modelos = Array.isArray(modelos) ? modelos.length : 'no es lista';
      if (Array.isArray(modelos)) out.listaModelos = modelos.map((o) => o.ds).slice(0, 400);
      const mo = Array.isArray(modelos) && modelos.find((o) => norm(o.ds) === norm(v?.modelo));
      if (mo) {
        const filtros = new URLSearchParams({ _token: ses.token, tipo: ses.tipo, motorizacion: '', categoria: '', segmento: '', marca: m.id, modelo: mo.id }).toString();
        const raw = await ajax(ses, listadoParams(ses, 'wltp', filtros));
        out.listadoClaves = Object.keys(raw || {}); out.listadoMuestra = (raw?.data || []).slice(0, 2); out.recordsFiltered = raw?.recordsFiltered;
        const el = await ajax(ses, listadoParams(ses, 'elec', filtros));
        out.elecClaves = Object.keys(el || {}); out.elecMuestra = (el?.data || []).slice(0, 2); out.elecRecordsFiltered = el?.recordsFiltered;
        const first = (el?.data || [])[0] || (raw?.data || [])[0];
        if (first) {
          const det = await ajax(ses, { campo: 'detalle', id: String(first[first.length - 1]).replace(/\D/g, '') });
          out.detalleClaves = Object.keys(det || {}); out.detalleParseado = parseDetalle(det);
          out.detalleFilas = [...String(det?.cuerpo || '').matchAll(/<td[^>]*class=["']titulo["'][^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => [strip(m[1]), strip(m[2]) || String(m[2]).slice(0, 120)]);
        }
      }
    }
    return out;
  }

  const marca = ses.marcas.find((o) => norm(o.text) === norm(v.marca));
  if (!marca) return { found: false, match: [], rows: [], motivo: `La marca «${v.marca}» no figura en el desplegable de marcas del IDAE.` };
  const modelos = await ajax(ses, { campo: 'modelo', id: marca.id });
  if (!Array.isArray(modelos)) throw new IdaeError('formato', 'La lista de modelos del IDAE no tiene el formato esperado.');
  const ids = modelos.filter((o) => norm(o.ds) === norm(v.modelo));
  if (!ids.length) return { found: false, match: [], rows: [], motivo: `El modelo «${v.modelo.trim()}» no figura entre los ${modelos.length} modelos de ${v.marca} en el IDAE.` };

  const rows = [];
  for (const mo of ids) {
    const filtros = new URLSearchParams({ _token: ses.token, tipo: ses.tipo, motorizacion: '', categoria: '', segmento: '', marca: marca.id, modelo: mo.id }).toString();
    for (const ciclo of ['wltp', 'elec']) {
      const { rows: rs, total } = parseListado(await ajax(ses, listadoParams(ses, ciclo, filtros)), ciclo);
      if (total > rs.length) throw new IdaeError('incompleto', `El IDAE devuelve ${total} filas y solo se leyeron ${rs.length}; no se afirma ausencia.`);
      rows.push(...rs);
    }
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const uniq = [...byId.values()];
  const cand = uniq.filter((r) => compara(r, v));
  const exactas = cand.filter((r) => compara(r, v) === 'exacta');
  if (!cand.length) return { found: false, match: [], rows: uniq, motivo: `Búsqueda completa en el IDAE: ${uniq.length} versiones de ${v.marca} ${v.modelo.trim()}, ninguna con la versión «${v.version.trim()}».` };
  if (!exactas.length) throw new IdaeError('ambiguo', `El IDAE tiene «${cand[0].nombre}» pero con consumos/emisiones distintos a los de tu base; no se asigna etiqueta.`);
  if (exactas.length > MAX_DETAIL) throw new IdaeError('ambiguo', `Hay ${exactas.length} filas idénticas en el IDAE; no se puede elegir una con seguridad.`);

  // Verificación con la ficha oficial (MTMA, motorización y etiqueta)
  const match = [];
  for (const r of exactas) {
    const d = parseDetalle(await ajax(ses, { campo: 'detalle', id: r.id }));
    if (d.mtma != null && v.mtma != null && Math.abs(d.mtma - v.mtma) > 0.5) continue;
    if (d.motorizacion && v.motorizacion && norm(d.motorizacion) !== norm(v.motorizacion)) continue;
    match.push({ ...r, etiqueta: d.etiqueta || r.etiqueta, etiquetaListado: r.etiqueta, etiquetaFicha: d.etiqueta, datos: d.datos });
  }
  if (!match.length) throw new IdaeError('ambiguo', 'La versión existe en el IDAE pero la ficha oficial (MTMA o motorización) no coincide con la de tu base; no se asigna etiqueta.');
  if (match.some((m) => m.etiquetaListado && m.etiquetaFicha && m.etiquetaListado !== m.etiquetaFicha))
    throw new IdaeError('ambiguo', 'El listado y la ficha del IDAE indican etiquetas distintas; no se asigna ninguna.');
  return { found: true, match, rows: uniq, paginas: 1 };
}

// ---------- catálogo completo de una marca (todas las versiones que publica el IDAE) ----------
export async function catalogoMarca(nombreMarca) {
  const ses = await abrirSesion();
  const marca = ses.marcas.find((o) => norm(o.text) === norm(nombreMarca));
  if (!marca) return { marca: null, rows: [], motivo: `La marca «${nombreMarca}» no figura en el desplegable de marcas del IDAE.` };
  const filtros = new URLSearchParams({ _token: ses.token, tipo: ses.tipo, motorizacion: '', categoria: '', segmento: '', marca: marca.id, modelo: '' }).toString();
  const por = { wltp: new Map(), elec: new Map() };
  for (const ciclo of ['wltp', 'elec']) {
    const first = parseListado(await ajax(ses, listadoParams(ses, ciclo, filtros, 0, MAX_ROWS)), ciclo);
    const got = new Map(first.rows.map((r) => [r.id, r]));
    const size = first.rows.length;
    if (first.total > size) {
      if (!size) throw new IdaeError('incompleto', 'El IDAE no devolvió filas aunque indica más resultados.');
      const starts = []; for (let st = size; st < first.total; st += size) starts.push(st);
      if (starts.length > 60) throw new IdaeError('incompleto', `La marca tiene ${first.total} filas; demasiadas para leerla entera.`);
      for (let i = 0; i < starts.length; i += 4)   // 4 peticiones a la vez, sin saturar al IDAE
        for (const pg of await Promise.all(starts.slice(i, i + 4).map(async (st) => parseListado(await ajax(ses, listadoParams(ses, ciclo, filtros, st, MAX_ROWS)), ciclo))))
          for (const r of pg.rows) got.set(r.id, r);
    }
    if (got.size < first.total) throw new IdaeError('incompleto', `Solo se leyeron ${got.size} de ${first.total} filas del IDAE (${ciclo}); no se afirma ausencia.`);
    por[ciclo] = got;
  }
  // n = columnas del listado eléctrico (MTMA en n[2], consumo kWh n[3], potencia n[4], autonomía n[5], batería n[6]); w = columnas WLTP (consumo mín/máx, CO2 mín/máx)
  const ids = new Set([...por.wltp.keys(), ...por.elec.keys()]);
  const rows = [...ids].map((id) => { const e = por.elec.get(id), w = por.wltp.get(id), base = e || w;
    return { id, nombre: base.nombre, e: (e && e.etiqueta) || (w && w.etiqueta) || null, c: e ? 'elec' : 'wltp', n: base.n, w: w ? w.n : null }; });
  // Nombre = Marca + Modelo + Versión: se separa con la lista oficial de modelos de la marca (el modelo más largo que encaje).
  let modelos = []; try { const m = await ajax(ses, { campo: 'modelo', id: marca.id }); if (Array.isArray(m)) modelos = m.map((o) => String(o.ds || '').trim()).filter(Boolean); } catch { /* sin lista: modelo = primera palabra */ }
  const mt = modelos.map((m) => ({ m, t: norm(m).split(' ').filter(Boolean) })).sort((a, b) => b.t.length - a.t.length);
  const bt = norm(marca.text).split(' ').filter(Boolean);
  const out = rows.map((r) => {
    const w = r.nombre.split(/\s+/).filter(Boolean), nw = w.map((x) => norm(x));
    let i = 0; if (bt.every((t, k) => nw[k] === t)) i = bt.length;
    const rest = w.slice(i), nr = nw.slice(i);
    const hit = mt.find((x) => x.t.length && x.t.length <= nr.length && x.t.every((t, k) => nr[k] === t));
    const n = hit ? hit.t.length : Math.min(1, rest.length);
    const e = por.elec.get(r.id);
    return { ...r, mo: rest.slice(0, n).join(' ') || marca.text, ve: rest.slice(n).join(' '),
      mt: e ? (e.raw[0] || '') : 'Combustión / híbrido (ciclo WLTP)', ca: e ? (e.raw[1] || '') : '' };
  });
  return { marca: marca.text, rows: out };
}

export async function listaMarcas() { const ses = await abrirSesion(); return ses.marcas.map((m) => m.text); }
