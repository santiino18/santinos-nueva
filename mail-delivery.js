// Delivery telemetry is separate from send acceptance. Never resend on a webhook,
// missing event, soft bounce or ambiguous response: that can duplicate mail.
export const DELIVERY_CHECK_DELAYS = [60000,300000,900000,3600000,21600000,86400000];
const EVENT_URL="https://api.brevo.com/v3/smtp/statistics/events";
const cleanId=v=>typeof v==="string"&&/^[A-Za-z0-9_.@<>+-]{3,160}$/.test(v)?v.replace(/^<|>$/g,""):"";
const cleanEmail=v=>typeof v==="string"?v.trim().toLowerCase():"";
const kinds={
  delivered:"delivered", deferred:"deferred", softbounce:"deferred",
  hardbounce:"bounced", bounced:"bounced", blocked:"blocked",
  invalidemail:"invalid", invalid:"invalid", spam:"spam", error:"error",
  unsubscribed:"unsubscribed"
};
export const terminalDelivery=s=>["delivered","bounced","blocked","invalid","spam","error","unsubscribed","review"].includes(s);
export function deliveryEventState(events,{messageId,email,since=0,now=Date.now()}){
  const id=cleanId(messageId),to=cleanEmail(email);
  if(!id||!to||!Array.isArray(events))return null;
  const matches=[];
  for(const e of events){
    if(cleanId(e?.messageId)!==id||cleanEmail(e?.email)!==to)continue;
    const state=kinds[String(e?.event||"").toLowerCase().replace(/[^a-z]/g,"")];
    if(!state)continue;
    const stamp=Number(e.ts_event||e.ts_epoch)*1000||Date.parse(e.date||"");
    if(!Number.isFinite(stamp)||stamp<=0||stamp>now+300000||(since&&stamp<since-300000))continue;
    matches.push({state,at:stamp});
  }
  // A recorded delivery is not undone by a later retry/deferred notification.
  const delivered=matches.filter(e=>e.state==="delivered").sort((a,b)=>b.at-a.at)[0];
  return delivered||matches.sort((a,b)=>b.at-a.at)[0]||null;
}
export function nextDeliveryCheck(attempt,acceptedAt,now=Date.now()){
  if(!Number.isInteger(attempt)||attempt<0||attempt>=DELIVERY_CHECK_DELAYS.length||!Number.isFinite(acceptedAt)||acceptedAt<=0)return 0;
  // Schedule from acceptance, with a minimum spacing after a slow or delayed check.
  const delay=DELIVERY_CHECK_DELAYS[attempt];
  return Math.max(now+60000,acceptedAt+delay);
}
export function retryAfterMs(header,now=Date.now()){
  if(!header)return 0;
  const seconds=/^\d+$/.test(header.trim())?Number(header.trim())*1000:Date.parse(header)-now;
  return Number.isFinite(seconds)&&seconds>0?Math.min(86400000,Math.ceil(seconds)):0;
}
export async function getBrevoDelivery(cfg,{messageId,email,since=0},fetcher=fetch){
  const id=cleanId(messageId),to=cleanEmail(email);
  if(!cfg?.apiKey||!id||!to||!Number.isFinite(since)||since<=0)return {ok:false,reason:"missing_identity"};
  const now=Date.now(),day=ms=>new Date(ms).toISOString().slice(0,10);
  const url=new URL(EVENT_URL);
  url.search=new URLSearchParams({email:to,messageId,startDate:day(Math.max(now-89*86400000,since-86400000)),endDate:day(now),limit:"100",sort:"desc"}).toString();
  try{
    const r=await fetcher(url.href,{headers:{accept:"application/json","api-key":cfg.apiKey},redirect:"error",signal:AbortSignal.timeout(8000)});
    if(!r.ok)return {ok:false,reason:"events_http_"+r.status,retryAfterMs:retryAfterMs(r.headers.get("retry-after"))};
    const data=await r.json();
    if(!Array.isArray(data?.events))return {ok:false,reason:"events_invalid"};
    return {ok:true,event:deliveryEventState(data.events,{messageId,email,since,now})};
  }catch{return {ok:false,reason:"events_unavailable"}}
}
