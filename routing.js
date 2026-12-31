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
