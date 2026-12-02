// Conector con la base de datos oficial del IDAE (https://coches.idae.es/base-datos/marca-y-modelo).
//
// IMPORTANTE: el IDAE no documenta ninguna API pública. Este conector NO inventa endpoints:
// descubre en tiempo de ejecución el formulario real de la página de búsqueda (action, método,
// campos, token) y lo envía igual que lo haría un navegador. Respeta robots.txt.
// Regla de seguridad: ante CUALQUIER duda (HTML no reconocido, paginación incompleta,
// coincidencia sin etiqueta legible) devuelve NO_COMPROBADO, nunca NO_APARECE.

export const IDAE_BASE = (process.env.IDAE_BASE || 'https://coches.idae.es').replace(/\/$/, '');
const SEARCH_PATH = process.env.IDAE_SEARCH_PATH || '/base-datos/marca-y-modelo';
const MAX_PAGES = Number(process.env.IDAE_MAX_PAGES || 8);
const TIMEOUT_MS = Number(process.env.IDAE_TIMEOUT_MS || 12000);
const UA = process.env.IDAE_USER_AGENT || 'OCAmotor-etiquetas/1.0 (consulta puntual y cacheada; contacto: configurar IDAE_USER_AGENT)';

export class IdaeError extends Error {
  // kind: 'conexion' | 'robots' | 'formato' | 'incompleto'
  constructor(kind, message) { super(message); this.kind = kind; }
}

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const decode = (s) => String(s)
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const strip = (h) => decode(h.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

async function http(url, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal, redirect: 'follow',
      headers: { 'user-agent': UA, 'accept-language': 'es-ES,es;q=0.9', accept: 'text/html,*/*', ...(opts.headers || {}) } });
    return r;
  } catch (e) {
    throw new IdaeError('conexion', `No se pudo conectar con el IDAE (${e.name === 'AbortError' ? 'tiempo agotado' : e.message}).`);
  } finally { clearTimeout(t); }
}

// ---------- robots.txt ----------
let robotsCache = { at: 0, rules: [] };
async function allowed(path) {
  if (Date.now() - robotsCache.at > 3600e3) {
    const r = await http(IDAE_BASE + '/robots.txt');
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
    robotsCache = { at: Date.now(), rules };
  }
  let verdict = true, best = -1;
  for (const rule of robotsCache.rules) {
    const neg = rule.startsWith('!'), p = neg ? rule.slice(1) : rule;
    if (path.startsWith(p.replace(/\*.*$/, '')) && p.length > best) { best = p.length; verdict = neg; }
  }
  return verdict;
}

// ---------- descubrimiento del formulario ----------
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : ''; };

export function parseForm(html) {
  for (const fm of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const body = fm[2], fields = { hidden: {}, inputs: [], selects: [] };
    for (const im of body.matchAll(/<input\b[^>]*>/gi)) {
      const n = attr(im[0], 'name'); if (!n) continue;
      const type = (attr(im[0], 'type') || 'text').toLowerCase();
      if (type === 'hidden') fields.hidden[n] = attr(im[0], 'value');
      else if (!['submit', 'button', 'checkbox', 'radio', 'image'].includes(type)) fields.inputs.push(n);
    }
    for (const sm of body.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
      const n = attr(sm[1], 'name'); if (!n) continue;
      const options = [...sm[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((o) => ({ value: attr(o[1], 'value'), text: strip(o[2]) }));
      fields.selects.push({ name: n, options });
    }
    const hasModel = fields.inputs.some((n) => /model/i.test(n));
    const hasBrand = fields.selects.some((s) => /marca|brand/i.test(s.name));
    if (hasModel && hasBrand) return { action: attr(fm[1], 'action'), method: (attr(fm[1], 'method') || 'get').toLowerCase(), ...fields };
  }
  return null;
}

// ---------- parseo de resultados ----------
export function parseResults(html) {
  const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((m) => m[0]);
  for (const t of tables) {
    const head = [...t.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((m) => norm(strip(m[1])));
    if (!head.length) continue;
    const col = (re) => head.findIndex((h) => re.test(h));
    const ix = { marca: col(/marca/), modelo: col(/modelo/), version: col(/versi|descrip/), etiqueta: col(/etiqueta/),
      motor: col(/motoriz/), comb: col(/combust/), co2: col(/co2|emision/), mtma: col(/mtma|masa/) };
    if (ix.modelo < 0 || ix.marca < 0) continue;
    const rows = [];
    for (const rm of t.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
      const cells = [...rm[0].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
      if (cells.length < head.length - 1) continue;
      const txt = cells.map(strip);
      const g = (k) => (ix[k] >= 0 ? txt[ix[k]] ?? '' : null);
      let etiqueta = null;
      if (ix.etiqueta >= 0) {
        const raw = cells[ix.etiqueta] || '';
        const cand = [strip(raw), attr((raw.match(/<img\b[^>]*>/i) || [''])[0], 'alt'), attr((raw.match(/<img\b[^>]*>/i) || [''])[0], 'src').split('/').pop().replace(/\.\w+$/, '')];
        for (const c of cand) { const m = String(c).trim().toUpperCase().match(/(?:^|[^A-Z0-9])([A-G]\+?)$|^([A-G]\+?)$/); if (m) { etiqueta = m[1] || m[2]; break; } }
      }
      rows.push({ marca: g('marca'), modelo: g('modelo'), version: g('version'), motor: g('motor'), comb: g('comb'), co2: g('co2'), mtma: g('mtma'), etiqueta });
    }
    return { recognized: true, rows, columns: head, hasEtiquetaColumn: ix.etiqueta >= 0 };
  }
  const empty = /no se (han )?(encontr|hallar)|sin resultados|ning[uú]n (resultado|veh[ií]culo)|0 resultados/i.test(strip(html));
  return { recognized: empty, rows: [], empty, columns: [] };
}

function nextPage(html, base) {
  const m = html.match(/<a\b[^>]*rel\s*=\s*["']?next["']?[^>]*>/i) || html.match(/<a\b[^>]*aria-label\s*=\s*["'][^"']*(siguiente|next)[^"']*["'][^>]*>/i);
  if (!m) return null;
  const h = attr(m[0], 'href'); return h ? new URL(h, base).href : null;
}

// ---------- coincidencia exacta ----------
// Exige igualdad normalizada de marca, modelo y versión; y, si el IDAE publica motorización/combustible/MTMA/CO2,
// que no contradigan al vehículo. No hay coincidencias "aproximadas": eso nunca produce una etiqueta.
export function exactMatch(row, v) {
  if (norm(row.marca) !== norm(v.marca) || norm(row.modelo) !== norm(v.modelo)) return false;
  if (norm(row.version) !== norm(v.version)) return false;
  if (row.motor != null && v.motorizacion && norm(row.motor) !== norm(v.motorizacion)) return false;
  if (row.comb != null && v.combustible && norm(row.comb) !== norm(v.combustible)) return false;
  const nn = (x) => { const n = parseFloat(String(x ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
  if (row.mtma != null && nn(row.mtma) != null && v.mtma != null && Math.abs(nn(row.mtma) - nn(v.mtma)) > 0.5) return false;
  return true;
}

// ---------- consulta ----------
export async function consultarIdae(v, { diagnose = false } = {}) {
  const searchUrl = IDAE_BASE + SEARCH_PATH;
  if (!(await allowed(SEARCH_PATH))) throw new IdaeError('robots', 'El robots.txt del IDAE no permite la consulta automática de esta ruta.');
  const page = await http(searchUrl);
  if (!page.ok) throw new IdaeError('conexion', `El IDAE respondió HTTP ${page.status} al abrir el buscador.`);
  const html = await page.text();
  const form = parseForm(html);
  if (!form) throw new IdaeError('formato', 'No se reconoce el formulario de búsqueda del IDAE (la web pudo cambiar).');
  if (diagnose) return { form: { ...form, hidden: Object.keys(form.hidden) } };

  const brandSel = form.selects.find((s) => /marca|brand/i.test(s.name));
  const opt = brandSel.options.find((o) => norm(o.text) === norm(v.marca));
  if (!opt) return { found: false, rows: [], motivo: `La marca «${v.marca}» no figura en el desplegable de marcas del IDAE.`, completa: true };
  const modelName = form.inputs.find((n) => /model/i.test(n));
  const params = new URLSearchParams({ ...form.hidden, [brandSel.name]: opt.value, [modelName]: v.modelo });
  const action = new URL(form.action || searchUrl, searchUrl).href;
  const aPath = new URL(action).pathname;
  if (!(await allowed(aPath))) throw new IdaeError('robots', 'El robots.txt del IDAE no permite la consulta automática de esta ruta.');

  let url = form.method === 'post' ? action : action + (action.includes('?') ? '&' : '?') + params;
  let init = form.method === 'post' ? { method: 'POST', body: params, headers: { 'content-type': 'application/x-www-form-urlencoded' } } : {};
  const all = []; let seenTable = false, pages = 0, sawEmpty = false;
  while (url && pages < MAX_PAGES) {
    const r = await http(url, init); pages++;
    if (!r.ok) throw new IdaeError('conexion', `El IDAE respondió HTTP ${r.status} a la búsqueda.`);
    const h = await r.text(), res = parseResults(h);
    if (!res.recognized) throw new IdaeError('formato', 'La respuesta del IDAE no tiene un formato de resultados reconocible.');
    if (res.empty) sawEmpty = true;
    if (res.rows.length || res.columns.length) seenTable = true;
    if (res.columns.length && !res.hasEtiquetaColumn) {
      // Los resultados no traen la etiqueta; se necesitaría abrir cada ficha: no se asume nada.
      all.push(...res.rows.map((x) => ({ ...x, etiqueta: null })));
    } else all.push(...res.rows);
    url = nextPage(h, r.url || action); init = {};
  }
  if (url) throw new IdaeError('incompleto', `La búsqueda en el IDAE tiene más de ${MAX_PAGES} páginas; no se pudo completar y no se afirma ausencia.`);
  if (!seenTable && !sawEmpty) throw new IdaeError('formato', 'Respuesta del IDAE sin resultados ni mensaje de «sin resultados».');
  return { found: all.some((r) => exactMatch(r, v)), rows: all, completa: true, paginas: pages,
    match: all.filter((r) => exactMatch(r, v)) };
}
