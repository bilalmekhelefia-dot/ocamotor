# Integración IDAE · OCAmotor

## Archivos
- `index.html` — TU web original; solo se han AÑADIDO un bloque CSS (antes de `</style>`) y un `<script>` (antes de `</body>`). Ninguna línea existente se ha modificado.
- `netlify/functions/idae-check.mjs` — función serverless (`POST /api/idae-check`): estados, caché, registro.
- `netlify/functions/idae-source.mjs` — conector con el IDAE (descubre el formulario real, respeta robots.txt).
- `netlify.toml`, `package.json` (dep. `@netlify/blobs`), `test/run.mjs` (`npm test`).

## Despliegue
1. Sube la carpeta a un repo Git y conéctalo en Netlify (Add new site → Import), o `netlify deploy --prod` con la CLI. Sin comando de build; publish = `.`
2. Variables de entorno (opcionales): `ADMIN_TOKEN` (protege listado/diagnóstico), `IDAE_USER_AGENT` (identifícate con un contacto), `IDAE_CACHE_DAYS` (30), `IDAE_MAX_PAGES` (8).
3. **Primera comprobación obligatoria en Netlify** (no se pudo hacer desde el entorno de desarrollo, que no tiene salida a coches.idae.es):
   `curl -H "x-admin-token: TU_TOKEN" "https://TU-SITIO/api/idae-check?diagnose=1"`
   Debe devolver el formulario real del IDAE (campos marca/modelo). Después abre una ficha en la web y revisa el resultado.
4. Vehículos sin etiqueta verificada: `GET /api/idae-check?estado=NO_APARECE` (mismo token).
