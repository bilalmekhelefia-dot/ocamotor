// Edge Function de Netlify: (1) pide usuario y contraseña si existen AUTH_USER y AUTH_PASS; (2) deja entrar solo a las IP de ALLOWED_IPS (separadas por comas), si está definida.
//   · Si ALLOWED_IPS no está definida, no bloquea a nadie (así no te quedas fuera antes de configurarla).
//   · /mi-ip siempre responde y muestra la IP desde la que se visita (solo la del propio visitante).
export default async (req, context) => {
  const ip = context.ip || '';
  const url = new URL(req.url);
  if (url.pathname === '/mi-ip') {
    return new Response(`Tu IP pública es: ${ip}\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
  // Usuario y contraseña (variables AUTH_USER y AUTH_PASS de Netlify; no se guardan en el código).
  const U = Deno.env.get('AUTH_USER') || '', P = Deno.env.get('AUTH_PASS') || '';
  if (U && P) {
    const h = req.headers.get('authorization') || '';
    let ok = false;
    if (h.startsWith('Basic ')) {
      try {
        const [u, ...r] = atob(h.slice(6)).split(':'), p = r.join(':');
        const eq = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; };
        ok = eq(u, U) & eq(p, P) ? true : false;
      } catch { ok = false; }
    }
    if (!ok) return new Response('Acceso restringido: usuario y contraseña necesarios.', { status: 401, headers: { 'www-authenticate': 'Basic realm="OCA Global", charset="UTF-8"', 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } });
  }
  const allowed = (Deno.env.get('ALLOWED_IPS') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.length || allowed.includes(ip)) return context.next();
  return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso restringido</title><body style="font:16px system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b1220;color:#fff;text-align:center"><div><h1>Acceso restringido</h1><p>Esta web solo está disponible desde una conexión autorizada.</p></div>',
    { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
};
export const config = { path: '/*' };
