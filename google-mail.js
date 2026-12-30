// Server-only adapter for the user's Apps Script MailApp web app.
// Google ContentService returns a one-time script.googleusercontent.com redirect;
// never forward the signed request body or credentials to that redirected URL.
import {emailOK} from "./mp-prueba.js";
import {validConfirmationSubject} from "./email.js";
const enc=new TextEncoder();
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
export const GOOGLE_PROVIDER="google_apps_script";
export const GOOGLE_DAILY_LIMIT=100;
export const GOOGLE_ROLLING_MS=86400000;
export const GOOGLE_BACKLOG_MS=86400000;
export const GOOGLE_AMBIGUOUS_MS=7200000;
export const GOOGLE_QUOTA_BACKOFF_MS=3600000;

export function selectedEmailProvider(env){
 const original=String(env?.EMAIL_PROVIDER||"").trim();
 return !original||original==="brevo"?"brevo":original===GOOGLE_PROVIDER?GOOGLE_PROVIDER:"invalid";
}
export function googleMailURL(raw){
 try{
  const u=new URL(String(raw||""));
  if(u.protocol!=="https:"||u.hostname!=="script.google.com"||u.username||u.password||u.port||u.search||u.hash)return "";
  if(!/^\/macros\/s\/[A-Za-z0-9_-]{10,220}\/exec$/.test(u.pathname))return "";
  return u.href;
 }catch{return ""}
}
export const googleMailSecretOK=s=>typeof s==="string"&&s.trim().length>=32&&s.length<=512;
export function googleMailConfig(env){
 const url=googleMailURL(env?.GOOGLE_MAIL_WEBAPP_URL),secret=env?.GOOGLE_MAIL_SHARED_SECRET;
 if(!url||!googleMailSecretOK(secret))return null;
 return {url,secret:secret.trim(),senderName:"Santino’s Barbería"};
}
export async function signGooglePayload(payload,secret){
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return hex(await crypto.subtle.sign("HMAC",key,enc.encode(payload)));
}
const result=(reason,{permanent=false,ambiguous=true,halt=false,quota=false,retryAfterMs=0}={})=>({ok:false,messageId:"",deduplicated:false,reason,permanent,ambiguous,halt,quota,retryAfterMs});
function safeRedirect(raw){
 try{
   const u=new URL(raw);
   return u.protocol==="https:"&&u.hostname==="script.googleusercontent.com"&&!u.username&&!u.password&&!u.port&&!u.hash&&u.pathname==="/macros/echo"?u.href:"";
 }catch{return ""}
}
// Definite failures here must be emitted by Apps Script BEFORE it calls MailApp.
// Unknown codes are always treated as potentially sent, never as permission to switch provider.
const definitePermanent=new Set(["invalid_payload","invalid_recipient","invalid_id","payload_too_large","bad_payload","bad_request","unauthorized","expired_request"]);
const definiteRetryable=new Set(["invalid_signature","bad_signature","invalid_timestamp","clock_skew","expired_timestamp","rate_limited"]);
const quotaCodes=new Set(["quota_exceeded","quota","daily_quota"]);
export async function sendGoogleAppsScriptEmail(cfg,{id,toEmail,subject,htmlContent,textContent}){
 if(!cfg||!googleMailURL(cfg.url)||!googleMailSecretOK(cfg.secret)||!uuid(id)||!emailOK(toEmail)||!validConfirmationSubject(subject)||typeof htmlContent!=="string"||htmlContent.length>90000||typeof textContent!=="string"||textContent.length>30000)
   return result("google_invalid_payload",{permanent:true,ambiguous:false});
 // JSON string is both signed and transmitted as-is. Do not reserialize on server.
 const payload=JSON.stringify({id,ts:Date.now(),to:toEmail,subject,html:htmlContent,text:textContent,name:cfg.senderName});
 try{
   const signature=await signGooglePayload(payload,cfg.secret);
   const signal=AbortSignal.timeout(15000);
   let response=await fetch(cfg.url,{method:"POST",headers:{accept:"application/json","content-type":"application/json"},body:JSON.stringify({payload,signature}),redirect:"manual",signal});
   if(response.status===302||response.status===303){
     const location=safeRedirect(response.headers.get("Location"));
     if(!location)return result("google_redirect_incierto");
     response=await fetch(location,{method:"GET",headers:{accept:"application/json"},redirect:"error",signal});
   }
   if(!response.ok)return result("google_http_incierto");
   // Do not accept an HTML sign-in page, generic success, or a different message ID as sent.
   if(!String(response.headers.get("content-type")||"").toLowerCase().includes("application/json"))return result("google_respuesta_incierta");
   if(Number(response.headers.get("Content-Length")||0)>16000)return result("google_respuesta_incierta");
   const raw=await response.text();if(raw.length>16000)return result("google_respuesta_incierta");
   let data;try{data=JSON.parse(raw)}catch{return result("google_respuesta_incierta")}
   if(data?.ok===true&&data.id===id)return {ok:true,messageId:id,deduplicated:false,permanent:false,ambiguous:false,reason:""};
   if(data?.ok!==false||typeof data.code!=="string"||typeof data.retryable!=="boolean")return result("google_respuesta_incierta");
   if(quotaCodes.has(data.code))return result("google_cuota_agotada",{quota:true,ambiguous:false,retryAfterMs:GOOGLE_QUOTA_BACKOFF_MS});
   if(definitePermanent.has(data.code)&&data.retryable===false)return result(data.code==="unauthorized"?"google_no_autorizado":"google_solicitud_rechazada",{permanent:true,ambiguous:false});
   if(data.code==="send_uncertain")return result("google_envio_incierto",{halt:true});
   if(["busy","lock_busy"].includes(data.code)&&data.retryable===true)return result("google_ocupado",{ambiguous:false,retryAfterMs:5000});
   if(["not_configured","config_missing"].includes(data.code)&&data.retryable===true)return result("google_config_pendiente",{ambiguous:false,retryAfterMs:300000});
   if(definiteRetryable.has(data.code)&&data.retryable===true)return result("google_reintento_pendiente",{ambiguous:false,retryAfterMs:60000});
   return result("google_envio_incierto",{halt:!data.retryable});
 }catch{return result("google_red_incierta")}
}
