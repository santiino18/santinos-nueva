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
</style>
<main><header><div class="tag">SANTINO’S · CRM</div><a href="/dueno">Panel del dueño</a></header><h1>Agenda en vivo</h1><small>Solo lectura · Actualización cada 3 segundos</small>
<form id="login" class="card"><h2>Acceso del dueño</h2><label>Contraseña del panel<input id="pw" type="password" autocomplete="current-password" required></label><button>Ingresar</button></form>
<p id="status" role="status"></p><section id="panel" hidden><div class="grid" id="metrics"></div><small>Cobros registrados según la fecha del turno. No es un extracto bancario.</small><section class="card" style="margin-top:16px"><h2>Turnos de hoy</h2><div id="turns"></div></section><button id="logout" style="margin-top:16px">Cerrar sesión</button></section></main>
<script>
const $=id=>document.getElementById(id),money=n=>new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:0}).format(n);
const date=()=>new Date(Date.now()-10800000).toISOString().slice(0,10);
const plus=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
function el(tag,text){let e=document.createElement(tag);e.textContent=text;return e}
async function api(path,body){let r=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});if(!r.ok)throw Error(r.status);return r.json()}
let active=false,busy=false;
function signed(on){active=on;$('login').hidden=on;$('panel').hidden=!on;if(!on){$('metrics').replaceChildren();$('turns').replaceChildren()}}
async function refresh(){if(busy||document.hidden)return;busy=true;
try{let session=await api('/api/session');if(session.session?.role!=='owner'){signed(false);$('status').textContent='Ingresá con tu acceso de dueño.';return}
let d=date(),week=plus(d,-((new Date(d+'T12:00:00Z').getUTCDay()+6)%7)),we=plus(week,6),ms=d.slice(0,7)+'-01',me=plus(new Date(Date.UTC(+d.slice(0,4),+d.slice(5,7),1,12)).toISOString().slice(0,10),-1);
let from=ms<week?ms:week,to=me>we?me:we;
let data=await api('/api/dashboard?from='+from+'&to='+to);if(data.session?.role!=='owner')throw Error('403');
signed(true);let turns=data.turns.filter(t=>!['cancelled','expired'].includes(t.status)&&t.mp_mode!=='test');
let sum=(a,b)=>turns.filter(t=>t.day>=a&&t.day<=b&&t.status!=='absent').reduce((n,t)=>n+(Number(t.paid)||0),0);
$('metrics').replaceChildren(...[['Hoy',d,d],['Semana',week,we],['Mes',ms,me]].map(([label,a,b])=>{let c=el('div','');c.className='card';c.append(el('small',label+' · '+a+(a===b?'':' a '+b)));let n=el('div',money(sum(a,b)));n.className='num';c.append(n);return c}));
let names=new Map(data.barbers.map(b=>[b.id,b.name])),rows=turns.filter(t=>t.day===d).sort((a,b)=>a.start-b.start).map(t=>{let row=el('div','');row.className='row';let time=String(Math.floor(t.start/60)).padStart(2,'0')+':'+String(t.start%60).padStart(2,'0');row.append(el('strong',time+' · '+t.service_name),el('span',(names.get(t.barber)||'Barbero')+' · '+({booked:'Confirmado',done:'Hecho',pending:'Pendiente',absent:'Ausente'}[t.status]||t.status)));return row});
$('turns').replaceChildren(...(rows.length?rows:[el('p','No hay turnos para hoy.')]));$('status').textContent='Actualizado a las '+new Date(data.updated).toLocaleTimeString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'});
}catch(e){if(e.message==='401'||e.message==='403'){signed(false);$('status').textContent='Volvé a ingresar como dueño.'}else $('status').textContent='Sin conexión. Los datos visibles pueden estar desactualizados.'}finally{busy=false}}
$('login').onsubmit=async e=>{e.preventDefault();try{await api('/api/login',{role:'owner',password:$('pw').value});$('pw').value='';await refresh()}catch{$('pw').value='';$('status').textContent='No se pudo ingresar. Revisá el acceso.'}};
$('logout').onclick=async()=>{try{await api('/api/logout',{});signed(false);$('status').textContent='Sesión cerrada.'}catch{$('status').textContent='No se pudo cerrar la sesión.'}};
setInterval(()=>{if(active&&!document.hidden)refresh()},3000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});refresh();
</script></html>`;
function crmPage(req){
 if(new URL(req.url).protocol!=='https:'||!['GET','HEAD'].includes(req.method))return new Response('No permitido',{status:403});
 return new Response(req.method==='HEAD'?null:page,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
}
