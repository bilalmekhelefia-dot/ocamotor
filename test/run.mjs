// Pruebas con un SERVIDOR SIMULADO que imita la estructura esperada (formulario + tabla). No es el IDAE real.
import http from 'node:http';
let mode='ok', hits=0;
const form=`<form action="/base-datos/resultados" method="post"><input type="hidden" name="_token" value="T0K"><select name="marca"><option value="">Cualquiera</option><option value="7">Audi</option><option value="9">BMW</option></select><input name="modelo"></form>`;
const table=(rows)=>`<table><tr><th>Marca</th><th>Modelo</th><th>Versión</th><th>Motorización</th><th>Etiqueta</th></tr>${rows.map(r=>`<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td></tr>`).join('')}</table>`;
const srv=http.createServer((q,s)=>{hits++;
 if(q.url=='/robots.txt'){s.end('User-agent: *\nDisallow: /etiqueta\n');return}
 if(mode=='down'){s.statusCode=503;s.end('x');return}
 if(q.url.startsWith('/base-datos/marca-y-modelo')){s.end(mode=='noform'?'<html>cambiado</html>':form);return}
 let b='';q.on('data',d=>b+=d);q.on('end',()=>{
  if(!b.includes('_token=T0K')){s.statusCode=419;s.end('csrf');return}
  const m=new URLSearchParams(b).get('modelo');
  if(mode=='unknown'){s.end('<html><body>Algo raro</body></html>');return}
  if(m=='Serie 3')s.end(table([['BMW','Serie 3','320d xDrive','Diésel','B'],['BMW','Serie 3','330e','Híbridos enchufables','A']]));
  else if(m=='X1')s.end(table([['BMW','X1','sDrive18d','Diésel','']]));
  else s.end('<p>No se han encontrado resultados</p>');});
});
await new Promise(r=>srv.listen(0,r));
process.env.IDAE_BASE='http://127.0.0.1:'+srv.address().port;
const {default:h,keyOf}=await import('../netlify/functions/idae-check.mjs');
const call=async(v,extra={})=>(await h(new Request('http://x/api/idae-check',{method:'POST',body:JSON.stringify({vehiculo:v,...extra})}))).json();
let ok=0,bad=0;const t=(n,c)=>{c?ok++:(bad++,console.log('FALLA',n))};
const B={marca:'BMW',combustible:'',categoria:'M1'};
let r;
r=await call({...B,modelo:'Serie 3',version:'330e',motorizacion:'Híbridos enchufables'});t('encontrada A',r.estado=='ETIQUETA_ENCONTRADA'&&r.etiqueta=='A'&&r.fuente);
r=await call({...B,modelo:'Serie 3',version:'320d xDrive',motorizacion:'Diésel'});t('distingue versión → B',r.estado=='ETIQUETA_ENCONTRADA'&&r.etiqueta=='B');
r=await call({...B,modelo:'Serie 3',version:'318i',motorizacion:'Gasolina'});t('versión inexistente → NO_APARECE (no hereda etiqueta)',r.estado=='NO_APARECE'&&!r.etiqueta);
r=await call({...B,modelo:'Serie 3',version:'330e',motorizacion:'Diésel'});t('motorización distinta → NO_APARECE',r.estado=='NO_APARECE');
r=await call({...B,modelo:'Modelo Raro',version:'x'});t('modelo ausente → NO_APARECE',r.estado=='NO_APARECE');
r=await call({marca:'Marca Falsa',modelo:'Z',version:'x'});t('marca fuera de desplegable → NO_APARECE',r.estado=='NO_APARECE');
r=await call({...B,modelo:'X1',version:'sDrive18d',motorizacion:'Diésel'});t('coincidencia sin etiqueta → NO_COMPROBADO',r.estado=='NO_COMPROBADO'&&!r.etiqueta);
const h0=hits;r=await call({...B,modelo:'Serie 3',version:'330e',motorizacion:'Híbridos enchufables'});t('caché: sin nueva consulta',r.desdeCache&&hits==h0);
mode='down';r=await call({...B,modelo:'Serie 3',version:'999',motorizacion:'Diésel'});t('IDAE caído → NO_COMPROBADO conexión',r.estado=='NO_COMPROBADO'&&r.tipo=='conexion');
r=await call({...B,modelo:'Serie 3',version:'330e',motorizacion:'Híbridos enchufables'},{force:true});t('fallo no pisa resultado verificado',r.estado=='NO_COMPROBADO'&&r.ultimoResultadoVerificado?.etiqueta=='A');
mode='noform';r=await call({...B,modelo:'Serie 3',version:'1',motorizacion:'x'});t('HTML cambiado → NO_COMPROBADO formato (nunca NO_APARECE)',r.estado=='NO_COMPROBADO'&&r.tipo=='formato');
mode='unknown';r=await call({...B,modelo:'Serie 3',version:'2',motorizacion:'x'});t('respuesta rara → NO_COMPROBADO',r.estado=='NO_COMPROBADO');
srv.close();process.env.IDAE_BASE='http://127.0.0.1:1';
r=await call({...B,modelo:'Serie 3',version:'3',motorizacion:'x'});t('sin red → NO_COMPROBADO conexión',r.estado=='NO_COMPROBADO'&&r.tipo=='conexion');
t('clave estable',keyOf({marca:'BMW',modelo:'a'})==keyOf({marca:'bmw ',modelo:'A'}));
const l=await(await h(new Request('http://x/api/idae-check?estado=NO_APARECE'))).json();t('listado registro',l.total>=4);
console.log(`ok=${ok} fallos=${bad}`);process.exit(bad?1:0);
