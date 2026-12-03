// Pruebas con un SERVIDOR SIMULADO que imita las llamadas internas del IDAE (formato deducido de su HTML/JS; el JSON real
// del listado NO está verificado). No es el IDAE real.
import http from 'node:http';
let mode='ok', hits=0;
const page=`<html><head><meta name="_token" content="TOK123"></head><body><form method="post"><input type="hidden" name="_token" value="TOK123"><input type="hidden" name="tipo" value="marca-y-modelo"><select name="marca"><option value="">* Cualquiera</option><option value="8">BMW</option><option value="3">Audi</option><option value="134">TESLA</option></select><select name="modelo"></select></form></body></html>`;
const img=(l)=>`<img src="/img/${l}.gif" title="Clasificación: ${l}">`;
const LIST={ 'BMW 116 31GE':['C',5.9,6.6,134,150,604259], 'BMW 116d 7M71':['C',4.5,5.3,118,140,600798], 'BMW 116d 7M71 Manual':['D',4.5,5.3,118,140,600796], 'BMW 118d X':['B',4.0,5.0,110,130,600801] };
const DET={604259:['BMW 116 31GE','Gasolina','1.960','C'],600798:['BMW 116d 7M71','Gasóleo','1.940','C'],600796:['BMW 116d 7M71 Manual','Gasóleo','1.925','D'],600801:['BMW 118d X','Gasóleo','1.900','A']};
const srv=http.createServer((q,s)=>{hits++;
 if(q.url=='/robots.txt'){s.end('User-agent: *\nDisallow: /etiqueta\n');return}
 if(mode=='down'){s.statusCode=503;s.end('x');return}
 if(q.url.startsWith('/base-datos/marca-y-modelo')){s.setHeader('set-cookie','laravel_session=SESS; path=/; HttpOnly');s.end(mode=='noform'?'<html>cambiado</html>':page);return}
 if(q.url=='/ajax'){let b='';q.on('data',d=>b+=d);q.on('end',()=>{
  if(q.headers['x-csrf-token']!='TOK123'||!(q.headers.cookie||'').includes('laravel_session=SESS')){s.statusCode=419;s.end('csrf');return}
  const p=new URLSearchParams(b),c=p.get('campo');s.setHeader('content-type','application/json');
  if(c=='modelo'){s.end(JSON.stringify(p.get('id')=='8'?[{id:1,ds:'116'},{id:2,ds:'116d'},{id:3,ds:'118d'},{id:4,ds:'X1'}]:p.get('id')=='134'?[{id:9,ds:'Model X'}]:[]));return}
  if(c=='listado'){ if(mode=='rare'){s.end('{"x":1}');return}
   const f=new URLSearchParams(p.get('filtros')),mo=f.get('modelo'),ci=p.get('ciclo');
   if(f.get('marca')=='8'&&mo==''){ if(mode=='cat-roto'){s.end(JSON.stringify({draw:1,recordsTotal:9,recordsFiltered:9,data:[]}));return}
    const all=Object.entries(LIST).map(([n,r])=>[n,img(r[0]),r[1],r[2],r[3],r[4],r[5]]);const st=+p.get('start'),ln=Math.min(+p.get('length'),mode=='cat-pag'?2:500);
    const tot=ci=='wltp'?all.length:0;s.end(JSON.stringify({draw:1,recordsTotal:tot,recordsFiltered:tot,data:ci=='wltp'?all.slice(st,st+ln):[]}));return}
   const names={1:['BMW 116 31GE'],2:['BMW 116d 7M71','BMW 116d 7M71 Manual'],3:['BMW 118d X'],4:[]}[mo]||[];
   if(f.get('marca')=='134'){const S=`<img src="/img/S.gif" title="Clasificación: Sin clasificación">`;const ev=[['TESLA  Model X Gran autonomía',548396,3040,'21.5','421.0','561.0','100.0'],['TESLA  Model X Gran autonomía',548397,3040,'21.5','421.0','561.0','100.0'],['TESLA  Model X Autonomía estándar',548400,2985,'22.8','350.0','377.0','75.0']];
   s.end(JSON.stringify({draw:1,recordsTotal:9,recordsFiltered:ev.length,data:ci=='wltp'?ev.map(e=>[e[0],S,'','','','',e[1]]):ev.map(e=>[e[0],S,'Eléctricos puros','M1',e[2],e[3],e[4],e[5],e[6],e[1]])}));return}
   const data=ci=='wltp'?names.map(n=>{const r=LIST[n];return [n,img(r[0]),r[1],r[2],r[3],r[4],r[5]]}):[];
   s.end(JSON.stringify({draw:1,recordsTotal:23977,recordsFiltered:data.length,data}));return}
  if(c=='detalle'&&['548396','548397','548400'].includes(p.get('id'))){const S=`<img src="/img/S.gif" title="Clasificación: Sin clasificación">`;s.end(JSON.stringify({titulo:'TESLA Model X',cuerpo:`<table><tr><td class="titulo">Nombre</td><td>TESLA Model X</td></tr><tr><td class="titulo">Motorización</td><td>Eléctricos puros</td></tr><tr><td class="titulo">MTMA</td><td>${p.get('id')=='548400'?'2.985':'3.040'}</td></tr><tr><td class="titulo">Cilindrada</td><td>0 cm 3</td></tr><tr><td class="titulo">Autonomía eléctrica</td><td>561,0 km</td></tr><tr><td class="titulo">Consumo eléctrico</td><td>21,50 kWh/100km</td></tr><tr><td class="titulo">Clasificación por Consumo Relativo</td><td>${S}</td></tr></table>`}));return}
  if(c=='detalle'){const d=DET[p.get('id')];s.end(JSON.stringify({titulo:d[0],cuerpo:`<table><tr><td class="titulo">Nombre</td><td>${d[0]}</td></tr><tr><td class="titulo">Motorización</td><td>${d[1]}</td></tr><tr><td class="titulo">MTMA</td><td>${d[2]}</td></tr><tr><td class="titulo">Clasificación por Consumo Relativo</td><td>${img(d[3])}</td></tr></table>`}));return}
  s.end('{}')});return}
 s.statusCode=404;s.end('')});
await new Promise(r=>srv.listen(0,r));
process.env.IDAE_BASE='http://127.0.0.1:'+srv.address().port;
const {default:h,keyOf}=await import('../netlify/functions/idae-check.mjs');
const call=async(v,extra={})=>(await h(new Request('http://x/api/idae-check',{method:'POST',body:JSON.stringify({vehiculo:v,...extra})}))).json();
let ok=0,bad=0;const t=(n,c)=>{c?ok++:(bad++,console.log('FALLA',n))};
const B={marca:'BMW',categoria:'M1'};
let r;
r=await call({...B,modelo:' 116',version:'31GE',motorizacion:'Gasolina',mtma:1960,consumo_min:5.9,consumo_max:6.6,co2_min:134,co2_max:150});
t('BMW 116 31GE → C',r.estado=='ETIQUETA_ENCONTRADA'&&r.etiqueta=='C'&&r.idaeId=='604259'&&r.fuente);
r=await call({...B,modelo:'116d',version:'7M71 Manual',motorizacion:'Gasóleo',mtma:1925,consumo_min:4.5,consumo_max:5.3,co2_min:118,co2_max:140});
t('distingue «7M71 Manual» → D (no hereda la C de 7M71)',r.estado=='ETIQUETA_ENCONTRADA'&&r.etiqueta=='D');
r=await call({...B,modelo:'116d',version:'7M71',motorizacion:'Gasóleo',mtma:1940});
t('7M71 → C',r.estado=='ETIQUETA_ENCONTRADA'&&r.etiqueta=='C');
r=await call({...B,modelo:'116d',version:'ZZZ',motorizacion:'Gasóleo'});
t('versión inexistente → NO_APARECE sin etiqueta',r.estado=='NO_APARECE'&&!r.etiqueta);
r=await call({...B,modelo:'Modelo Raro',version:'x'});t('modelo ausente → NO_APARECE',r.estado=='NO_APARECE');
r=await call({marca:'Marca Falsa',modelo:'Z',version:'x'});t('marca ausente → NO_APARECE',r.estado=='NO_APARECE');
r=await call({...B,modelo:'118d',version:'X',motorizacion:'Gasóleo',mtma:1900,consumo_min:9,consumo_max:9,co2_min:200,co2_max:200});
t('mismo nombre, cifras distintas → NO_COMPROBADO (no NO_APARECE ni etiqueta)',r.estado=='NO_COMPROBADO'&&!r.etiqueta&&r.tipo=='ambiguo');
r=await call({...B,modelo:'116',version:'31GE',motorizacion:'Gasolina',mtma:1500});
t('MTMA distinta en ficha → NO_COMPROBADO',r.estado=='NO_COMPROBADO'&&!r.etiqueta);
r=await call({...B,modelo:'118d',version:'X',motorizacion:'Gasóleo',mtma:1900,consumo_min:4.0,consumo_max:5.0,co2_min:110,co2_max:130});
t('listado B vs ficha A → NO_COMPROBADO',r.estado=='NO_COMPROBADO'&&!r.etiqueta);
const h0=hits;r=await call({...B,modelo:' 116',version:'31GE',motorizacion:'Gasolina',mtma:1960,consumo_min:5.9,consumo_max:6.6,co2_min:134,co2_max:150});
t('caché: sin nueva consulta',r.desdeCache&&hits==h0);
r=await call({marca:'TESLA',modelo:' Model X',version:'Gran autonomía',motorizacion:'Eléctricos puros',mtma:3040,consumo_elec:21.5,autonomia:561});
t('Tesla (2 filas idénticas) → ENCONTRADA sin clasificación, con datos',r.estado=='ETIQUETA_ENCONTRADA'&&r.sinClasificacion&&r.etiqueta=='Sin clasificación'&&r.datos.some(x=>x[0]=='Autonomía eléctrica'));
r=await call({marca:'TESLA',modelo:'Model X',version:'Autonomía estándar',motorizacion:'Eléctricos puros',mtma:2985,consumo_elec:22.8,autonomia:377});
t('Tesla estándar → ENCONTRADA',r.estado=='ETIQUETA_ENCONTRADA'&&r.sinClasificacion);
r=await call({marca:'TESLA',modelo:'Model X',version:'Gran autonomía',motorizacion:'Eléctricos puros',mtma:3040,consumo_elec:21.5,autonomia:300});
t('Tesla con autonomía distinta → NO_COMPROBADO',r.estado=='NO_COMPROBADO'&&!r.etiqueta);
r=await call({marca:'TESLA',modelo:'Model X',version:'Autonomía estándar',motorizacion:'Eléctricos puros',mtma:2985,consumo_elec:228,autonomia:377});
t('consumo con coma perdida (228 en vez de 22,8) → ENCONTRADA',r.estado=='ETIQUETA_ENCONTRADA');
r=await call({marca:'TESLA',modelo:'Model X',version:'Plaid',motorizacion:'Eléctricos puros'});
t('Tesla versión inexistente → NO_APARECE',r.estado=='NO_APARECE');
mode='down';r=await call({...B,modelo:'116d',version:'N1',motorizacion:'Gasóleo'});t('IDAE caído → NO_COMPROBADO conexión',r.estado=='NO_COMPROBADO'&&r.tipo=='conexion');
r=await call({...B,modelo:' 116',version:'31GE',motorizacion:'Gasolina',mtma:1960,consumo_min:5.9,consumo_max:6.6,co2_min:134,co2_max:150},{force:true});
t('fallo no pisa resultado verificado',r.estado=='NO_COMPROBADO'&&r.ultimoResultadoVerificado?.etiqueta=='C');
mode='noform';r=await call({...B,modelo:'116d',version:'N2',motorizacion:'x'});t('HTML cambiado → NO_COMPROBADO formato',r.estado=='NO_COMPROBADO'&&r.tipo=='formato');
mode='rare';r=await call({...B,modelo:'116d',version:'N3',motorizacion:'x'});t('JSON raro → NO_COMPROBADO formato (nunca NO_APARECE)',r.estado=='NO_COMPROBADO'&&r.tipo=='formato');
mode='ok';const d=await(await h(new Request('http://x/api/idae-check?diagnose=1&marca=BMW&modelo=116'))).json();t('diagnóstico',d.ok&&d.token&&d.marcas==3&&d.listadoMuestra?.length==1);
const cat=async(m)=>(await (await import('../netlify/functions/idae-catalogo.mjs')).default(new Request('http://x/api/idae-catalogo?marca='+encodeURIComponent(m)))).json();
let k=await cat('BMW');t('catálogo BMW completo',k.estado=='OK'&&k.total==4&&k.rows.some(x=>x.nombre=='BMW 116 31GE'&&x.e=='C'));
mode='cat-pag';let k2=await cat('Audi');t('marca sin filas en el simulado → catálogo vacío pero OK',k2.estado=='OK'&&k2.total==0);
// paginación: se fuerza otra marca para saltar la caché del anterior
const {catalogoMarca}=await import('../netlify/functions/idae-source.mjs');const k3=await catalogoMarca('BMW');t('catálogo paginado (2 en 2) sin perder filas',k3.rows.length==4);
mode='cat-roto';let ok4=false;try{await catalogoMarca('BMW')}catch(e){ok4=e.kind=='incompleto'}t('catálogo incompleto → error, nunca «vacío válido»',ok4);
mode='ok';
srv.close();process.env.IDAE_BASE='http://127.0.0.1:1';
r=await call({...B,modelo:'116d',version:'N4',motorizacion:'x'});t('sin red → NO_COMPROBADO conexión',r.estado=='NO_COMPROBADO'&&r.tipo=='conexion');
t('clave estable',keyOf({marca:'BMW',modelo:'a'})==keyOf({marca:'bmw ',modelo:'A'}));
console.log(`ok=${ok} fallos=${bad}`);process.exit(bad?1:0);
