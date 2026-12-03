// Netlify Function v2: catálogo completo de UNA marca en el IDAE (nombres, versiones y clasificación publicados).
//   GET /api/idae-catalogo?marca=BMW  ->  { estado:'OK', marca, total, fecha, rows:[{id,nombre,e,c,n}] }  |  { estado:'ERROR', motivo, tipo }
// Se guarda en caché (memoria + Netlify Blobs) para no repetir consultas al IDAE. Nunca inventa filas.
import { catalogoMarca, listaMarcas, IdaeError, norm } from './idae-source.mjs';

const TTL_DIAS = Number(process.env.IDAE_CATALOG_DAYS || 7);
const mem = new Map(), inflight = new Map(), hits = new Map();
const json = (o, s = 200, cache = 'no-store') => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache } });
async function store() { try { const { getStore } = await import('@netlify/blobs'); return getStore({ name: 'idae-catalogo', consistency: 'strong' }); } catch { return null; } }

export default async (req) => {
  if (new URL(req.url).searchParams.get('marcas')) {
    try { const m = await listaMarcas(); return json({ estado: 'OK', marcas: m }, 200, 'public, max-age=3600'); }
    catch (e) { return json({ estado: 'ERROR', tipo: e instanceof IdaeError ? e.kind : 'conexion', motivo: e instanceof IdaeError ? e.message : 'Error técnico al leer las marcas del IDAE.' }); }
  }
  const marca = new URL(req.url).searchParams.get('marca')?.slice(0, 80) || '';
  if (!marca.trim()) return json({ estado: 'ERROR', tipo: 'peticion', motivo: 'Falta la marca.' }, 400);
  const key = 'v2_' + norm(marca).replace(/ /g, '_'), now = Date.now();
  const ip = req.headers.get('x-nf-client-connection-ip') || 'x', h = (hits.get(ip) || []).filter((t) => now - t < 60e3); h.push(now); hits.set(ip, h);
  if (h.length > 90) return json({ estado: 'ERROR', tipo: 'limite', motivo: 'Demasiadas consultas; inténtalo en un minuto.' }, 429);

  let c = mem.get(key);
  if (!c) { const s = await store(); if (s) { try { c = await s.get(key, { type: 'json' }); } catch { /* sin caché persistente */ } } }
  if (c && now - Date.parse(c.fecha) < TTL_DIAS * 864e5) { mem.set(key, c); return json(c, 200, 'public, max-age=1800'); }

  let p = inflight.get(key);
  if (!p) { p = catalogoMarca(marca).finally(() => inflight.delete(key)); inflight.set(key, p); }
  try {
    const r = await p;
    const out = { estado: 'OK', marca: r.marca, total: r.rows.length, fecha: new Date().toISOString(), rows: r.rows, motivo: r.motivo || null };
    mem.set(key, out); const s = await store(); if (s) { try { await s.setJSON(key, out); } catch { /* ok */ } }
    return json(out, 200, 'public, max-age=1800');
  } catch (e) {
    if (c) return json(c, 200);   // mejor un catálogo algo viejo (y verificado) que ninguno
    return json({ estado: 'ERROR', tipo: e instanceof IdaeError ? e.kind : 'conexion', motivo: e instanceof IdaeError ? e.message : 'Error técnico inesperado al consultar el IDAE.' });
  }
};
export const config = { path: '/api/idae-catalogo' };
