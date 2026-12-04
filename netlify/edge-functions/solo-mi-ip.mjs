// Edge Function de Netlify: deja entrar solo a las IP indicadas en la variable de entorno ALLOWED_IPS (separadas por comas).
//   · Si ALLOWED_IPS no está definida, no bloquea a nadie (así no te quedas fuera antes de configurarla).
//   · /mi-ip siempre responde y muestra la IP desde la que se visita (solo la del propio visitante).
export default async (req, context) => {
  const ip = context.ip || '';
  const url = new URL(req.url);
  if (url.pathname === '/mi-ip') {
    return new Response(`Tu IP pública es: ${ip}\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
  const allowed = (Deno.env.get('ALLOWED_IPS') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.length || allowed.includes(ip)) return context.next();
  return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso restringido</title><body style="font:16px system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b1220;color:#fff;text-align:center"><div><h1>Acceso restringido</h1><p>Esta web solo está disponible desde una conexión autorizada.</p></div>',
    { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
};
export const config = { path: '/*' };
