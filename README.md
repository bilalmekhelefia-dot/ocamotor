# OCAmotor · Buscador de vehículos

Buscador web de vehículos con base de datos propia (106.623 registros) y comprobación de la **etiqueta energética oficial del IDAE** en cada ficha.

## Cómo funciona
- La base de vehículos propia es la referencia: **todos los vehículos se muestran siempre**, estén o no en el IDAE.
- Al abrir una ficha, la web consulta la función `/api/idae-check` (Netlify Function), que busca el vehículo en https://coches.idae.es/base-datos/marca-y-modelo y exige coincidencia exacta de marca, modelo, versión y motorización.
- Estados posibles:
  - **ETIQUETA IDAE ENCONTRADA**: coincidencia verificada; se muestra la etiqueta, la fecha y la fuente.
  - **NO APARECE EN EL IDAE**: el vehículo no figura en el IDAE tras una búsqueda completa. Nunca se asigna la etiqueta de otro vehículo.
  - **NO SE HA PODIDO COMPROBAR**: fallo técnico o de conexión («ERROR DE CONEXIÓN CON EL IDAE»). Se puede reintentar.
- Los resultados verificados se guardan aparte (estado, fecha, motivo) sin modificar los datos originales.

## Estructura
| Archivo | Descripción |
|---|---|
| `index.html` | La web (diseño original + intro animada + bloque IDAE + campo «Fila en el Excel») |
| `netlify/functions/idae-check.mjs` | Función: estados, caché y registro |
| `netlify/functions/idae-source.mjs` | Conector con el IDAE (respeta robots.txt) |
| `netlify.toml` | Configuración de Netlify |
| `package.json` | Dependencia `@netlify/blobs` |
| `test/run.mjs` | Pruebas con un IDAE simulado (`npm test`) |

## Despliegue en Netlify
1. Sube todo el contenido de este repositorio a GitHub.
2. En https://app.netlify.com/start importa el repositorio. Build command vacío, Publish directory `.`.
3. Comprueba en *Logs → Functions* que aparece `idae-check`.
4. Abre `https://TU-SITIO.netlify.app/api/idae-check?diagnose=1`: debe devolver el formulario real del IDAE.

## Variables de entorno (opcionales)
| Variable | Uso |
|---|---|
| `ADMIN_TOKEN` | Protege el listado y el diagnóstico (cabecera `x-admin-token`) |
| `IDAE_USER_AGENT` | Identificación de las consultas, con un contacto |
| `IDAE_CACHE_DAYS` | Días de caché (por defecto 30) |
| `IDAE_MAX_PAGES` | Páginas máximas por búsqueda (por defecto 8) |

## Listado de vehículos que no aparecen en el IDAE
`GET /api/idae-check?estado=NO_APARECE` (con `x-admin-token` si está configurado).

## IDAE primero, Excel como respaldo
- Al elegir una marca (hasta 4 marcas a la vez), la web pide al IDAE su catálogo completo (`/api/idae-catalogo?marca=…`, en caché 7 días).
- En el listado salen primero los vehículos que el IDAE publica, con su etiqueta; después los que solo están en el Excel, con la insignia «SOLO EN EL EXCEL» (la ficha dice «NO APARECE EN EL IDAE»).
- Si el IDAE no responde, se muestra el Excel completo con el aviso «IDAE no disponible ahora». Nunca se oculta ni se sustituye un vehículo.
- Con muchas marcas a la vez no se consulta; hay que acotar por marca.

## Cómo consulta al IDAE
Reproduce las llamadas internas de la web del IDAE (sesión + token, `POST /ajax` con `modelo`, `listado` y `detalle`). El «Nombre» del IDAE es Marca + Modelo + Versión, igual que en la base propia. Solo da etiqueta si coinciden nombre, consumos/emisiones, MTMA y motorización; ante cualquier duda devuelve «No se ha podido comprobar».

## Estado conocido
- El formato exacto del JSON del listado del IDAE no se ha podido verificar desde el entorno de desarrollo. Diagnóstico: `/api/idae-check?diagnose=1&marca=BMW&modelo=116`.
- No incluye fotografías de los vehículos ni informe descargable.


## Pestañas IDAE | Excel

- **Excel**: tu base de datos de siempre (sin cambios).
- **IDAE**: copia del catálogo oficial (coches.idae.es) con la misma interfaz: filtros, buscador, tarjetas, ficha y orden. Los nombres de marca/modelo/versión son los del IDAE.
- La primera vez se descargan todas las marcas (varios minutos, barra de progreso); se guarda en el navegador (IndexedDB) y en el servidor (Netlify Blobs, 7 días). Botón «Actualizar desde el IDAE» para refrescar.
- Endpoints nuevos: `GET /api/idae-catalogo?marcas=1` (lista de marcas) y `GET /api/idae-catalogo?marca=X` (ahora con modelo, versión, motorización y categoría).

## Acceso solo desde tu IP

1. Abre `https://TU-SITIO.netlify.app/mi-ip` desde la conexión que quieres autorizar y copia la IP.
2. Netlify → Site configuration → Environment variables → añade `ALLOWED_IPS` con esa IP (varias, separadas por comas).
3. Haz un nuevo deploy. Para quitar la restricción, borra la variable y vuelve a desplegar.

## Usuario y contraseña

En Netlify → Site configuration → Environment variables añade `AUTH_USER` y `AUTH_PASS` y vuelve a desplegar. La web (y la API) pedirán esas credenciales. No se guardan en el código.
