import {buildConfirmationEmail,calendarData,DEFAULT_CLIENT_ORIGIN} from "./email.js";
import {serveAsset} from "./assets.js";
import {serveEmailPhoto} from "./email-photo.js";
// Each Worker chooses a constant role in its own entry point; incoming headers cannot change it.
const rules={
 owner:{GET:["/api/public","/api/slots","/api/session","/api/dashboard","/api/live","/api/calendar.ics","/api/reviews/owner"],POST:["/api/reviews/issue","/api/reviews/moderate","/api/login","/api/logout","/api/book","/api/staff","/api/appointment","/api/attendance","/api/ai","/api/mp/webhook","/api/mp/check"]},
 staff:{GET:["/api/public","/api/slots","/api/session","/api/dashboard","/api/live"],POST:["/api/login","/api/logout","/api/book","/api/appointment","/api/attendance","/api/ai"]},
 client:{GET:["/api/public","/api/slots","/api/live","/api/calendar.ics"],POST:["/api/request","/api/ai","/api/mp/start","/api/mp/status","/api/mp/cancel","/api/mp/switch-cash","/api/booking"]}
};
export const allowedRoute=(site,path,method)=>Boolean(rules[site]?.[method]?.includes(path));
export const scopeHeader="x-santino-internal-site";
const paths={owner:new Set(["/","/dueno"]),staff:new Set(["/","/equipo","/barberos"]),client:new Set(["/","/clientes"])};
const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
const htmlHeaders={"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self' wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
export async function serve(req,env,site,html){
  const u=new URL(req.url);
  if(u.protocol!=="https:")return json({error:"Usá HTTPS."},403);
  if(site==="owner"&&u.pathname==="/crm")return crmPage(req);
  // Static, clearly labelled sample; contains no real appointment, lookup token or customer data.
  if(site==="owner" && ["/assets/email-preview.html","/assets/email-demo.ics"].includes(u.pathname)){
    if(!["GET","HEAD"].includes(req.method))return json({error:"Método no permitido."},405);
    const fixture={id:"demo-only",code:"SNT-PRUEBA",customer:"Alex (ejemplo)",serviceName:"Mullet Moderno",barberName:"Nicolás",day:"2027-01-05",start:1050,duration:50,viewToken:"",clientOrigin:DEFAULT_CLIENT_ORIGIN,demo:true};
    if(u.pathname.endsWith(".ics")){
      const cal=calendarData({...fixture,serviceName:"PRUEBA · Mullet Moderno",clientOrigin:""});
      return new Response(req.method==="HEAD"?null:cal.ics,{headers:{"Content-Type":"text/calendar; charset=utf-8","Content-Disposition":'inline; filename="santinos-demostracion.ics"',"Cache-Control":"no-store","X-Robots-Tag":"noindex","X-Content-Type-Options":"nosniff"}});
    }
    return new Response(req.method==="HEAD"?null:buildConfirmationEmail(fixture).htmlContent,{headers:{...htmlHeaders,"X-Robots-Tag":"noindex"}});
  }
  const asset=serveEmailPhoto(u.pathname,req.method)||serveAsset(u.pathname,req.method);
  if(asset)return asset;
  if(u.pathname.startsWith("/api/")){
    if(!allowedRoute(site,u.pathname,req.method))return json({error:"Esta función no pertenece a este sitio."},404);
    if(req.method==="POST"||u.pathname==="/api/live"){
      if(u.pathname!=="/api/mp/webhook"&&req.headers.get("origin")!==u.origin)return json({error:"Origen no permitido."},403);
      if(req.method==="POST"&&!req.headers.get("content-type")?.startsWith("application/json"))return json({error:"Formato incorrecto."},415);
      if(Number(req.headers.get("content-length")||0)>20000)return json({error:"Solicitud demasiado grande."},413);
    }
    const headers=new Headers(req.headers);headers.set(scopeHeader,site);
    // Each private login scope is checked again inside the Durable Object.
    const forwarded=new Request(req,{headers});
    try{return await env.AGENDA.get(env.AGENDA.idFromName("santino-nueva-v1")).fetch(forwarded)}
    catch{return json({error:"Agenda temporalmente no disponible."},503)}
  }
  if(!["GET","HEAD"].includes(req.method))return json({error:"Método no permitido."},405);
  if(!paths[site]?.has(u.pathname))return json({error:"Página no encontrada en este sitio."},404);
  return new Response(req.method==="HEAD"?null:html,{headers:htmlHeaders});
}

// Owner-only data is fetched through the existing authenticated dashboard API.
const page=`<!doctype html><html lang="es-AR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Santino’s · CRM en vivo</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#151510;color:#f5f3e9;font:16px system-ui,sans-serif}main{max-width:980px;margin:auto;padding:24px 16px 48px}header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.tag{color:#c0fe34;letter-spacing:.14em;font-weight:700;font-size:12px}h1,h2{font-family:Georgia,serif;font-weight:400;margin:14px 0}h1{font-size:clamp(38px,8vw,64px)}h2{font-size:27px}.card{background:#22221b;border:1px solid #454435;border-radius:20px;padding:18px;min-width:0;overflow-wrap:anywhere}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:10px;margin:18px 0}.num{font:clamp(24px,6vw,38px) Georgia,serif;color:#c0fe34;margin-top:8px}small{color:#c5c3b7}button,input{font:inherit;border-radius:12px;padding:12px;border:1px solid #77705b;min-height:44px}button{background:#c0fe34;color:#151510;font-weight:700;cursor:pointer}input{display:block;width:100%;font-size:16px;background:#171710;color:white;margin:10px 0}a{color:#c0fe34}.row{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;border-top:1px solid #454435;padding:12px 0}[hidden]{display:none!important}

.lux{position:relative;overflow:hidden;margin:20px 0;padding:clamp(16px,4vw,28px);border:1px solid #65573d;border-radius:24px;background:radial-gradient(ellipse at 100% 0%,#403523 0%,transparent 48%),linear-gradient(145deg,#24221a,#171711 75%);box-shadow:0 16px 45px #0004,inset 0 1px 0 #e7cd8540}
.lux-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}.lux h2{margin:4px 0 8px}.eyebrow{font-size:11px;font-weight:700;letter-spacing:.16em;color:#ddc386;text-transform:uppercase}.live-dot{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:#d4f98b}.live-dot:before{content:'';width:8px;height:8px;border-radius:50%;background:#c0fe34;box-shadow:0 0 12px #c0fe3480}
.periods{display:flex;gap:4px;padding:4px;border:1px solid #504936;border-radius:30px;background:#14140f;margin:14px 0;width:fit-content}.periods button{min-height:38px;padding:8px 15px;border:0;border-radius:22px;background:transparent;color:#d0c8b5;font-size:14px}.periods button[aria-pressed=true]{color:#171710;background:#c0fe34;box-shadow:0 0 18px #c0fe3425}
.chart-value{font:clamp(30px,7vw,48px) Georgia,serif;color:#f5dfaa}.plot{height:190px;display:flex;align-items:stretch;gap:clamp(2px,.8vw,9px);padding:12px 2px 0;background:repeating-linear-gradient(to top,transparent 0,transparent calc(25% - 1px),#d1b77824 calc(25% - 1px),#d1b77824 25%);border-bottom:1px solid #786745}.plot button{display:flex;align-items:flex-end;justify-content:center;flex:1;min-width:0;min-height:0;padding:0;border:0;border-radius:5px 5px 0 0;background:none;position:relative}.plot .bar{display:block;width:100%;height:100%;border-radius:5px 5px 0 0;transform:scaleY(var(--level,0));transform-origin:bottom;background:linear-gradient(180deg,#f6dfa1,#bd9b52 46%,#65502a);box-shadow:inset 0 1px 0 #fff7;transition:transform 650ms cubic-bezier(.2,.75,.25,1)}.plot button:focus-visible,.periods button:focus-visible{outline:2px solid #c0fe34;outline-offset:2px}.plot button:hover .bar,.plot button:focus .bar{background:linear-gradient(#e1ffa2,#9ac62c)}.axis{display:flex;justify-content:space-between;color:#c5b99d;font-size:11px;margin-top:7px}.chart-detail{min-height:20px;margin:12px 0 0;color:#e4d6b4;font-size:13px}.chart-note{display:block;margin-top:6px}@media(prefers-reduced-motion:reduce){.plot .bar{transition:none}}
</style>
<main><header><div class="tag">SANTINO’S · CRM</div><a href="/dueno">Panel del dueño</a></header><h1>Agenda en vivo</h1><small>Solo lectura · Actualización cada 3 segundos</small>
<form id="login" class="card"><h2>Acceso del dueño</h2><label>Contraseña del panel<input id="pw" type="password" autocomplete="current-password" required></label><button>Ingresar</button></form>
<p id="status" role="status"></p><section id="panel" hidden><div class="grid" id="metrics"></div><section class="lux" aria-labelledby="chart-title"><div class="lux-top"><div><div class="eyebrow">Santino’s · Finanzas</div><h2 id="chart-title">Evolución de ingresos</h2></div><span class="live-dot" id="live-state">En vivo</span></div><div class="periods" aria-label="Período del gráfico"><button type="button" data-period="day" aria-pressed="false">Día</button><button type="button" data-period="week" aria-pressed="true">Semana</button><button type="button" data-period="month" aria-pressed="false">Mes</button></div><div class="chart-value" id="chart-total">$ 0</div><small class="chart-note" id="chart-range"></small><div id="plot" class="plot" aria-label="Ingresos por fecha"></div><div class="axis" id="axis" aria-hidden="true"></div><p id="chart-detail" class="chart-detail">Elegí una barra para ver el detalle.</p><small>Importes registrados según la fecha del turno, en pesos argentinos.</small></section><small>Cobros registrados según la fecha del turno. No es un extracto bancario.</small><section class="card" style="margin-top:16px"><h2>Turnos de hoy</h2><div id="turns"></div></section><button id="logout" style="margin-top:16px">Cerrar sesión</button></section></main>
<script>
const $=id=>document.getElementById(id),money=n=>new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:0}).format(n);
const date=()=>new Date(Date.now()-10800000).toISOString().slice(0,10);
const plus=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
function el(tag,text){let e=document.createElement(tag);e.textContent=text;return e}
async function api(path,body){let r=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});if(!r.ok)throw Error(r.status);return r.json()}
let active=false,busy=false;
let period='week',chartData=null,chartKey='',selected=null,currentBins=[];
function chartRender(){
 if(!chartData)return;
 const {d,week,we,ms,me,turns}=chartData;
 const a=period==='day'?d:period==='week'?week:ms,b=period==='day'?d:period==='week'?we:me;
 let bins=[];
 if(period==='day'){for(let h=0;h<24;h++)bins.push({key:String(h).padStart(2,'0')+':00',label:String(h).padStart(2,'0')+':00',value:0})}
 else{for(let x=a;x<=b;x=plus(x,1))bins.push({key:x,label:new Date(x+'T12:00:00Z').toLocaleDateString('es-AR',{timeZone:'UTC',weekday:period==='week'?'short':undefined,day:'numeric',month:period==='week'?'short':undefined}),value:0})}
 currentBins=bins;const lookup=new Map(bins.map(v=>[v.key,v]));
 for(const t of turns){if(t.day<a||t.day>b||t.status==='absent')continue;const key=period==='day'?String(Math.floor(t.start/60)).padStart(2,'0')+':00':t.day;const bin=lookup.get(key);if(bin)bin.value+=Math.max(0,Number(t.paid)||0)}
 const total=bins.reduce((n,v)=>n+v.value,0),max=Math.max(1,...bins.map(v=>v.value));
 $('chart-total').textContent=money(total);$('chart-range').textContent=a===b?a:a+' a '+b;
 const key=period+'|'+a+'|'+b,plot=$('plot');
 if(key!==chartKey){chartKey=key;selected=null;plot.replaceChildren();for(const bin of bins){const button=el('button','');button.type='button';const bar=el('span','');bar.className='bar';button.append(bar);button.onclick=()=>{selected=bin.key;showDetail(currentBins)};plot.append(button)}$('axis').replaceChildren(...[bins[0].label,bins[Math.floor((bins.length-1)/2)].label,bins[bins.length-1].label].map(v=>el('span',v)))}
 bins.forEach((bin,i)=>{const btn=plot.children[i];btn.title=bin.label+' · '+money(bin.value);btn.setAttribute('aria-label',btn.title);btn.firstChild.style.setProperty('--level',String(bin.value/max))});showDetail(bins);
}
function showDetail(bins){const bin=bins.find(v=>v.key===selected);$('chart-detail').textContent=bin?bin.label+' · '+money(bin.value):'Elegí una barra para ver el detalle.'}
document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{period=b.dataset.period;document.querySelectorAll('[data-period]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));chartRender()});

function signed(on){active=on;$('login').hidden=on;$('panel').hidden=!on;if(!on){$('metrics').replaceChildren();$('turns').replaceChildren();$('plot').replaceChildren();chartData=null;chartKey='';selected=null}}
async function refresh(){if(busy||document.hidden)return;busy=true;
try{let session=await api('/api/session');if(session.session?.role!=='owner'){signed(false);$('status').textContent='Ingresá con tu acceso de dueño.';return}
let d=date(),week=plus(d,-((new Date(d+'T12:00:00Z').getUTCDay()+6)%7)),we=plus(week,6),ms=d.slice(0,7)+'-01',me=plus(new Date(Date.UTC(+d.slice(0,4),+d.slice(5,7),1,12)).toISOString().slice(0,10),-1);
let from=ms<week?ms:week,to=me>we?me:we;
let data=await api('/api/dashboard?from='+from+'&to='+to);if(data.session?.role!=='owner')throw Error('403');
signed(true);let turns=data.turns.filter(t=>!['cancelled','expired'].includes(t.status)&&t.mp_mode!=='test');
chartData={d,week,we,ms,me,turns};chartRender();$('live-state').textContent='En vivo';
let sum=(a,b)=>turns.filter(t=>t.day>=a&&t.day<=b&&t.status!=='absent').reduce((n,t)=>n+(Number(t.paid)||0),0);
$('metrics').replaceChildren(...[['Hoy',d,d],['Semana',week,we],['Mes',ms,me]].map(([label,a,b])=>{let c=el('div','');c.className='card';c.append(el('small',label+' · '+a+(a===b?'':' a '+b)));let n=el('div',money(sum(a,b)));n.className='num';c.append(n);return c}));
let names=new Map(data.barbers.map(b=>[b.id,b.name])),rows=turns.filter(t=>t.day===d).sort((a,b)=>a.start-b.start).map(t=>{let row=el('div','');row.className='row';let time=String(Math.floor(t.start/60)).padStart(2,'0')+':'+String(t.start%60).padStart(2,'0');row.append(el('strong',time+' · '+t.service_name),el('span',(names.get(t.barber)||'Barbero')+' · '+({booked:'Confirmado',done:'Hecho',pending:'Pendiente',absent:'Ausente'}[t.status]||t.status)));return row});
$('turns').replaceChildren(...(rows.length?rows:[el('p','No hay turnos para hoy.')]));$('status').textContent='Actualizado a las '+new Date(data.updated).toLocaleTimeString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'});
}catch(e){if(e.message==='401'||e.message==='403'){signed(false);$('status').textContent='Volvé a ingresar como dueño.'}else {$('status').textContent='Sin conexión. Los datos visibles pueden estar desactualizados.';$('live-state').textContent='Sin conexión'}}finally{busy=false}}
$('login').onsubmit=async e=>{e.preventDefault();try{await api('/api/login',{role:'owner',password:$('pw').value});$('pw').value='';await refresh()}catch{$('pw').value='';$('status').textContent='No se pudo ingresar. Revisá el acceso.'}};
$('logout').onclick=async()=>{try{await api('/api/logout',{});signed(false);$('status').textContent='Sesión cerrada.'}catch{$('status').textContent='No se pudo cerrar la sesión.'}};
setInterval(()=>{if(active&&!document.hidden)refresh()},3000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});refresh();
</script></html>`;
function crmPage(req){
 if(new URL(req.url).protocol!=='https:'||!['GET','HEAD'].includes(req.method))return new Response('No permitido',{status:403});
 return new Response(req.method==='HEAD'?null:page,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
}
