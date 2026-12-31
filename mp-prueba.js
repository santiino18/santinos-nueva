// Mercado Pago Checkout Pro via Orders API. No browser keys or card collection.
// Only the seller's Worker receives credentials. All monetary decisions use authenticated API reads.
export const MP_PAYMENT_MINUTES=8;
const encoder=new TextEncoder();
const MP_BASE="https://api.mercadopago.com";
export const orderIdOK=v=>typeof v==="string"&&/^ORD(?:TST)?[A-Z0-9]{12,60}$/i.test(v);
export const emailOK=v=>typeof v==="string"&&v.length<=128&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export const mpConfig=env=>{
 const mode=env.MP_MODE;
 const t=env.MP_ACCESS_TOKEN,secret=env.MP_WEBHOOK_SECRET;
 if(!["test","live"].includes(mode)||typeof t!=="string"||t.length<20)return null;
 const hasSecret=typeof secret==="string"&&secret.length>=12;
 // Test checkout may reconcile directly with the authenticated Orders API. Live checkout always requires signed notifications.
 if(mode==="live"&&!hasSecret)return null;
 // New Checkout Pro Orders test credentials can also start with APP_USR. The returned order ID must still be ORDTST in test mode.
 if(mode==="test"&&!/^(TEST-|APP_USR-)/.test(t)||mode==="live"&&!t.startsWith("APP_USR-"))return null;
 return {mode,token:t,secret:hasSecret?secret:null};
};
export const mpModeId=(id,mode)=>orderIdOK(id)&&(mode==="test"?/^ORDTST/i.test(id):!/^ORDTST/i.test(id));
export function checkoutURL(value){
 try{
  const u=new URL(value);
  if(u.protocol!=="https:"||u.username||u.password||u.port||!/(^|\.)mercadopago\.com(?:\.ar)?$/i.test(u.hostname)||!u.pathname.startsWith("/checkout/"))return null;
  return u.href;
 }catch{return null}
}
export function amountCents(value){
 if(typeof value!=="string"&&typeof value!=="number")return null;
 const s=String(value);
 if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(s))return null;
 const [a,b=""]=s.split("."); const n=Number(a)*100+Number(b.padEnd(2,"0"));
 return Number.isSafeInteger(n)?n:null;
}
export function orderBody(t,m,email,origin){
 const makeReturn=tag=>{const u=new URL("/",origin);u.searchParams.set("payment",m.lookup);u.searchParams.set("mp_return",tag);return u.href};
 const amount=Number(t.price).toFixed(2);
 return {type:"online",processing_mode:"manual",capture_mode:"automatic",total_amount:amount,external_reference:"santino_"+t.id,
  expiration_time:`PT${MP_PAYMENT_MINUTES}M`,description:"Turno en Santino’s",payer:{email},items:[{title:t.service_name,quantity:1,unit_price:amount}],
  config:{statement_descriptor:"SANTINOS",online:{success_url:makeReturn("success"),failure_url:makeReturn("failure"),pending_url:makeReturn("pending"),auto_return:"all"},payment_method:{max_installments:1,not_allowed_types:["ticket","atm"]}}};
}
export async function mpFetch(config,path,{method="GET",body,key}={}){
 const headers={Authorization:"Bearer "+config.token,Accept:"application/json"};
 if(key)headers["X-Idempotency-Key"]=key;
 if(body!==undefined)headers["Content-Type"]="application/json";
 try{
  const r=await fetch(MP_BASE+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(12500)});
  let value=null;try{value=await r.json()}catch{}
  return {ok:r.ok,status:r.status,value};
 }catch{return {ok:false,status:0,value:null}}
}
// A signed event is only a notification. Its body never establishes the payment status.
export async function validWebhook(req,secret){
 if(typeof secret!=="string"||secret.length<12)return null;
 const u=new URL(req.url),id=u.searchParams.get("data.id"),rid=req.headers.get("x-request-id"),sig=req.headers.get("x-signature");
 if(!orderIdOK(id)||!rid||rid.length>150||!/^[A-Za-z0-9_.-]+$/.test(rid)||!sig||sig.length>280)return null;
 const pairs=sig.split(",").map(s=>s.trim().split("="));const ts=pairs.find(x=>x[0]==="ts")?.[1],v1=pairs.find(x=>x[0]==="v1")?.[1];
 if(!ts||!/^\d{10,16}$/.test(ts)||!v1||!/^[a-fA-F0-9]{64}$/.test(v1))return null;
 const manifest="id:"+id.toLowerCase()+";request-id:"+rid+";ts:"+ts+";";
 const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 const bytes=Uint8Array.from(v1.match(/../g).map(v=>parseInt(v,16)));
 if(!await crypto.subtle.verify("HMAC",key,bytes,encoder.encode(manifest)))return null;
 return id;
}
export function verifiedOrder(order,m,t){
 if(!order||!mpModeId(order.id,m.mode)||typeof order.external_reference!=="string"||order.external_reference!=="santino_"+t.id||order.currency!=="ARS"||order.type!=="online"||order.processing_mode!=="manual"||amountCents(order.total_amount)!==m.amount*100||(m.order_id&&m.order_id.toUpperCase()!==String(order.id).toUpperCase()))return false;
 return true;
}
export const providerPaid=(order,m)=>order.status==="processed"&&order.status_detail==="accredited"&&amountCents(order.total_paid_amount)===m.amount*100;
export const shortCode=id=>"SNT-"+String(id||"").replace(/-/g,"").slice(0,8).toUpperCase();
const safeToken=v=>typeof v==="string"&&/^[a-z0-9_]{1,50}$/i.test(v)?v.toLowerCase():"rejected";
export function inspectOrderPayments(order){
 const payments=Array.isArray(order?.transactions?.payments)?order.transactions.payments:[];
 const hasPayments=payments.length>0;
 if(!hasPayments||!["created","action_required"].includes(String(order?.status||"")))return {hasPayments,attemptRejected:false,attemptDetail:""};
 if(payments.some(p=>["processed","processing"].includes(String(p?.status||""))))return {hasPayments,attemptRejected:false,attemptDetail:""};
 const last=payments[payments.length-1];
 const st=String(last?.status||"");
 if(st==="failed"||st==="rejected")return {hasPayments,attemptRejected:true,attemptDetail:safeToken(last?.status_detail||"rejected")};
 return {hasPayments,attemptRejected:false,attemptDetail:""};
}
export const toRFC3339=ms=>new Date(ms).toISOString().replace(/\.\d{3}Z$/,"Z");
export async function searchOrderByReference(config,apptId,createdMs){
 const ref="santino_"+apptId;
 const now=Date.now();
 const begin=toRFC3339(Math.min(createdMs||now,now)-86400000);
 const buildPath=endMs=>`/v1/orders?begin_date=${encodeURIComponent(begin)}&end_date=${encodeURIComponent(toRFC3339(endMs))}&external_reference=${encodeURIComponent(ref)}&offset=0&limit=10`;
 let res=await mpFetch(config,buildPath(now+60000));
 if(!res.ok&&res.status===400)res=await mpFetch(config,buildPath(now));
 if(!res.ok)return {ok:false,status:res.status,matches:[]};
 const list=Array.isArray(res.value?.data)?res.value.data:Array.isArray(res.value?.results)?res.value.results:[];
 const matches=list.filter(o=>String(o?.external_reference||"")===ref);
 return {ok:true,status:res.status,matches};
}

