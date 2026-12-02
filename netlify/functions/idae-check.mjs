// Netlify Function v2: comprobación de la etiqueta energética oficial del IDAE para UN vehículo de la base propia.
//   POST /api/idae-check   { vehiculo:{marca,modelo,version,categoria,motorizacion,combustible,mtma,co2_wltp}, force?:true }
//   GET  /api/idae-check?estado=NO_APARECE   (listado del registro; exige cabecera x-admin-token si ADMIN_TOKEN está definido)
//   GET  /api/idae-check?diagnose=1          (muestra el formulario real descubierto en el IDAE; mismo token)
//
// Estados devueltos (nunca otros):
//   ETIQUETA_ENCONTRADA · NO_APARECE · NO_COMPROBADO
// Los datos originales del vehículo no se modifican: el registro guarda aparte el estado, la fecha y el motivo.
import { createHash } from 'node:crypto';
import { consultarIdae, IdaeError, norm } from './idae-source.mjs';

const TTL_DIAS = Number(process.env.IDAE_CACHE_DAYS || 30);
const mem = new Map();            // respaldo si Netlify Blobs no está disponible
const inflight = new Map();       // evita consultas duplicadas simultáneas
const hits = new Map();           // límite de uso básico por IP

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function store() {
  try { const { getStore } = await import('@netlify/blobs'); return getStore({ name: 'idae-registry', consistency: 'strong' }); }
  catch { return null; }
}
const rget = async (k) => { const s = await store(); if (!s) return mem.get(k) || null; try { return (await s.get(k, { type: 'json' })) || null; } catch { return mem.get(k) || null; } };
const rset = async (k, v) => { mem.set(k, v); const s = await store(); if (s) { try { await s.setJSON(k, v); } catch { /* el respaldo en memoria ya lo guarda */ } } };

export const keyOf = (v) => createHash('sha1').update(['marca', 'modelo', 'version', 'categoria', 'motorizacion', 'combustible', 'mtma', 'co2_wltp', 'consumo_min', 'consumo_max', 'co2_min', 'co2_max', 'consumo_elec', 'autonomia']
  .map((k) => norm(v[k] ?? '')).join('|')).digest('hex');

const clean = (v) => {
  const o = {};
  for (const k of ['marca', 'modelo', 'version', 'categoria', 'motorizacion', 'combustible']) o[k] = String(v?.[k] ?? '').slice(0, 300);
  for (const k of ['mtma', 'co2_wltp', 'consumo_min', 'consumo_max', 'co2_min', 'co2_max', 'consumo_elec', 'autonomia']) o[k] = v?.[k] == null || v[k] === '' ? null : Number(v[k]);
  return o;
};

function resolver(r, v) {
  if (r.found) {
    const labels = [...new Set(r.match.map((m) => m.etiqueta).filter(Boolean))];
    if (!labels.length) return { estado: 'NO_COMPROBADO', tipo: 'formato', motivo: 'El IDAE lista este vehículo pero la etiqueta no se pudo leer con seguridad; no se asigna ninguna.' };
    if (labels.length > 1 || r.match.some((m) => !m.etiqueta)) return { estado: 'NO_COMPROBADO', tipo: 'ambiguo', motivo: `El IDAE devuelve varias coincidencias con etiquetas distintas (${labels.join(', ')}); no se asigna ninguna.` };
    const id = r.match[0].id, sin = labels[0] === 'SIN', datos = r.match[0].datos || [];
    return { estado: 'ETIQUETA_ENCONTRADA', etiqueta: sin ? 'Sin clasificación' : labels[0], sinClasificacion: sin, datos, idaeId: id,
      motivo: `Coincidencia exacta de marca, modelo, versión y datos técnicos en el IDAE (ficha nº ${id}).` + (sin ? ' El IDAE no asigna letra de eficiencia (A–G) a este vehículo, habitual en eléctricos puros.' : '') };
  }
  return { estado: 'NO_APARECE', motivo: r.motivo };
}

async function comprobar(v) {
  try { return resolver(await consultarIdae(v), v); }
  catch (e) {
    if (e instanceof IdaeError) return { estado: 'NO_COMPROBADO', tipo: e.kind, motivo: e.message };
    return { estado: 'NO_COMPROBADO', tipo: 'conexion', motivo: 'Error técnico inesperado al consultar el IDAE.' };
  }
}

const admin = (req) => !process.env.ADMIN_TOKEN || req.headers.get('x-admin-token') === process.env.ADMIN_TOKEN;

export default async (req) => {
  const url = new URL(req.url);

  if (req.method === 'GET') {
    if (!admin(req)) return json({ error: 'No autorizado' }, 401);
    if (url.searchParams.get('diagnose')) {
      try { return json({ ok: true, ...(await consultarIdae({ marca: url.searchParams.get('marca') || '', modelo: url.searchParams.get('modelo') || '' }, { diagnose: true })) }); }
      catch (e) { return json({ ok: false, tipo: e.kind, error: e.message }); }
    }
    const want = url.searchParams.get('estado') || 'NO_APARECE', out = [];
    const s = await store();
    if (s) { for await (const page of s.list({ paginate: true })) for (const b of page.blobs) { const r = await rget(b.key); if (r?.estado === want) out.push(r); } }
    else for (const r of mem.values()) if (r.estado === want) out.push(r);
    return json({ estado: want, total: out.length, vehiculos: out });
  }
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const ip = req.headers.get('x-nf-client-connection-ip') || 'x', now = Date.now();
  const h = (hits.get(ip) || []).filter((t) => now - t < 60e3); h.push(now); hits.set(ip, h);
  if (h.length > 40) return json({ error: 'Demasiadas consultas; inténtalo en un minuto.' }, 429);

  let body; try { body = await req.json(); } catch { return json({ error: 'JSON no válido' }, 400); }
  const v = clean(body?.vehiculo);
  if (!v.marca.trim() || !v.modelo.trim()) return json({ error: 'Faltan marca y modelo' }, 400);
  const key = keyOf(v);

  const prev = await rget(key);
  const fresh = prev && prev.estado !== 'NO_COMPROBADO' && now - Date.parse(prev.fecha) < TTL_DIAS * 864e5;
  if (fresh && !body.force) return json({ ...pub(prev), desdeCache: true });

  let p = inflight.get(key);
  if (!p) { p = comprobar(v).finally(() => inflight.delete(key)); inflight.set(key, p); }
  const r = await p;
  const rec = { key, estado: r.estado, etiqueta: r.etiqueta || null, sinClasificacion: !!r.sinClasificacion, datos: r.datos || [], idaeId: r.idaeId || null, motivo: r.motivo, tipo: r.tipo || null,
    fecha: new Date().toISOString(), fuente: r.estado === 'ETIQUETA_ENCONTRADA' ? 'IDAE · coches.idae.es' : null, vehiculo: v };
  // Un fallo técnico nunca pisa un resultado verificado anterior.
  if (r.estado !== 'NO_COMPROBADO' || !prev) await rset(key, rec);
  return json({ ...pub(r.estado === 'NO_COMPROBADO' && prev ? { ...rec } : rec), desdeCache: false, ultimoResultadoVerificado: r.estado === 'NO_COMPROBADO' && prev && prev.estado !== 'NO_COMPROBADO' ? pub(prev) : undefined });
};

const pub = ({ estado, etiqueta, sinClasificacion, datos, idaeId, motivo, tipo, fecha, fuente }) => ({ estado, etiqueta, sinClasificacion, datos, idaeId, motivo, tipo, fecha, fuente });

export const config = { path: '/api/idae-check' };
