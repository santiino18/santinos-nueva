import assert from "node:assert/strict";
import {test} from "node:test";
import {deliveryEventState,getBrevoDelivery,nextDeliveryCheck,terminalDelivery,retryAfterMs,DELIVERY_CHECK_DELAYS} from "../mail-delivery.js";
import {ownerMailDelivery} from "../owner-mail-status.js";
import {BREVO_IDEMPOTENCY_WINDOW_MS,sendBrevoEmail} from "../email.js";
const now=Date.now(),id="<fixture@brevo.example>",email="fixture@example.invalid";
const event=(state,extra={})=>({messageId:id,email,event:state,date:new Date(now).toISOString(),...extra});
const state=events=>deliveryEventState(events,{messageId:id,email,since:now-1000,now});
test("provider acceptance is not delivery",()=>assert.equal(state([event("sent")]),null));
test("exact message identity required",()=>assert.equal(state([event("delivered",{messageId:"other@example.invalid"})]),null));
test("recipient identity required",()=>assert.equal(state([event("delivered",{email:"other@example.invalid"})]),null));
test("brackets and email case normalized",()=>assert.equal(state([event("delivered",{messageId:"fixture@brevo.example",email:email.toUpperCase()})]).state,"delivered"));
test("stale events ignored",()=>assert.equal(state([event("delivered",{date:new Date(now-86400000).toISOString()})]),null));
test("future events ignored",()=>assert.equal(state([event("delivered",{date:new Date(now+86400000).toISOString()})]),null));
test("delivery wins over delayed deferred events",()=>assert.equal(state([event("delivered"),event("deferred",{ts_event:Math.floor((now+1000)/1000)})]).state,"delivered"));
for(const [raw,want] of [["hard_bounce","bounced"],["soft_bounce","deferred"],["blocked","blocked"],["invalid_email","invalid"],["spam","spam"],["error","error"],["unsubscribed","unsubscribed"]]){
 test("maps "+raw,()=>assert.equal(state([event(raw)]).state,want));
}
test("terminal failures do not automatically resend",()=>{for(const s of ["bounced","blocked","invalid","spam","error","unsubscribed","review"])assert(terminalDelivery(s));assert(!terminalDelivery("deferred"))});
test("polling is bounded and spaced",()=>{assert.equal(nextDeliveryCheck(0,now,now),now+60000);assert.equal(nextDeliveryCheck(99,now,now),0);assert.equal(nextDeliveryCheck(1,0,now),0);assert.equal(DELIVERY_CHECK_DELAYS.length,6)});
test("rate limit seconds and dates respected with cap",()=>{assert.equal(retryAfterMs("120",now),120000);assert.equal(retryAfterMs("999999",now),86400000);assert.equal(retryAfterMs("bad",now),0);assert(retryAfterMs(new Date(now+60000).toUTCString(),now)>58000)});
test("Brevo idempotency window stays below documented TTL",()=>assert(BREVO_IDEMPOTENCY_WINDOW_MS<15*60000));
test("lookup uses exact provider endpoint, key header and no redirects",async()=>{
 let seen;const r=await getBrevoDelivery({apiKey:"fixture-key"},{messageId:id,email,since:now-1000},async(u,o)=>{seen={u:new URL(u),o};return Response.json({events:[event("delivered")]})});
 assert.equal(r.event.state,"delivered");assert.equal(seen.u.origin,"https://api.brevo.com");assert.equal(seen.u.pathname,"/v3/smtp/statistics/events");assert.equal(seen.u.searchParams.get("messageId"),id);assert.equal(seen.o.redirect,"error");assert.equal(seen.o.headers["api-key"],"fixture-key");
});
test("missing identity never calls provider",async()=>{let n=0;const r=await getBrevoDelivery({apiKey:"x"},{email,since:now},async()=>{n++;});assert(!r.ok);assert.equal(n,0)});
test("provider lookup errors never imply delivery",async()=>{for(const f of [async()=>new Response("bad",{status:503}),async()=>Response.json({}),async()=>{throw Error("offline")}]){const r=await getBrevoDelivery({apiKey:"x"},{messageId:id,email,since:now},f);assert(!r.ok);assert(!r.event)}});
test("event lookup respects provider retry-after",async()=>{const r=await getBrevoDelivery({apiKey:"x"},{messageId:id,email,since:now},async()=>new Response("",{status:429,headers:{"retry-after":"120"}}));assert.equal(r.retryAfterMs,120000)});
test("owner sees delivered separately from accepted",()=>{const base={state:"sent",provider:"brevo",has_recipient:1,recipient:email,sent_at:now};assert.equal(ownerMailDelivery(base).state,"accepted");assert.equal(ownerMailDelivery({...base,delivery_state:"delivered",delivery_event_at:now}).state,"delivered");assert.equal(ownerMailDelivery({...base,delivery_state:"bounced"}).state,"failed")});
test("send 429 carries retry delay",async()=>{const orig=globalThis.fetch;try{globalThis.fetch=async()=>new Response("{}",{status:429,headers:{"retry-after":"90"}});const r=await sendBrevoEmail({apiKey:"fixture",senderEmail:"sender@example.invalid"},{toEmail:email,subject:"Santino’s | Tu turno está confirmado",htmlContent:"x",textContent:"x"});assert.equal(r.retryAfterMs,90000);assert(!r.ambiguous)}finally{globalThis.fetch=orig}});
