import assert from "node:assert/strict";
import {test} from "node:test";
import {createHmac,randomUUID} from "node:crypto";
import {googleMailURL,googleMailConfig,selectedEmailProvider,signGooglePayload,sendGoogleAppsScriptEmail} from "../google-mail.js";
const url="https://script.google.com/macros/s/FIXTUREDEPLOYMENTID0000/exec",secret="local-fixture-signature-key-"+"x".repeat(32);
const cfg=googleMailConfig({GOOGLE_MAIL_WEBAPP_URL:url,GOOGLE_MAIL_SHARED_SECRET:secret});
const args={id:randomUUID(),toEmail:"test@example.com",subject:"Santino’s | Tu turno está confirmado · SNT-1234ABCD",htmlContent:"<p>Fixture</p>",textContent:"Fixture"};
test("exact HMAC serialization and configuration allowlist",async()=>{
 assert.equal(selectedEmailProvider({}),"brevo");assert.equal(selectedEmailProvider({EMAIL_PROVIDER:"unknown"}),"invalid");
 assert.equal(googleMailURL(url),url);assert(cfg);
 for(const bad of ["https://script.google.com.evil.example/macros/s/FIXTUREDEPLOYMENTID0000/exec","http://script.google.com/macros/s/FIXTUREDEPLOYMENTID0000/exec","https://script.google.com/macros/s/FIXTUREDEPLOYMENTID0000/dev",url+"?x=1",url+"#z","https://foo@script.google.com/macros/s/FIXTUREDEPLOYMENTID0000/exec"]){assert.equal(googleMailURL(bad),"");assert.equal(googleMailConfig({GOOGLE_MAIL_WEBAPP_URL:bad,GOOGLE_MAIL_SHARED_SECRET:secret}),null)}
 const payload=JSON.stringify({id:args.id,ts:1,to:"fixture@example.com",html:"ñ"});
 assert.equal(await signGooglePayload(payload,secret),createHmac("sha256",secret).update(payload).digest("hex"));
});
test("redirect allowlist: never send a signed payload outside configured endpoint",async()=>{
 const original=globalThis.fetch;let calls=[];
 try{
   globalThis.fetch=async(u,init)=>{calls.push([u,init]);return new Response(null,{status:302,headers:{Location:"https://evil.example/macros/echo?token=fixture"}})};
   const a=await sendGoogleAppsScriptEmail(cfg,args);assert.equal(a.ok,false);assert.equal(a.ambiguous,true);assert.equal(calls.length,1);
   calls=[];globalThis.fetch=async(u,init)=>{calls.push([u,init]);if(calls.length===1)return new Response(null,{status:303,headers:{Location:"https://script.googleusercontent.com/macros/echo?fixture=1"}});return Response.json({ok:true,id:args.id})};
   const b=await sendGoogleAppsScriptEmail(cfg,args);assert(b.ok);assert.equal(calls.length,2);assert.equal(calls[1][1].method,"GET");assert.equal(calls[1][1].body,undefined);assert.deepEqual(calls[1][1].headers,{accept:"application/json"});assert.equal(calls[1][1].signal,calls[0][1].signal);
 }finally{globalThis.fetch=original}
});
test("strict verified result and known Google codes",async()=>{
 const original=globalThis.fetch;
 try{
   for(const [response,expected] of [
    [new Response("<html>Login</html>",{status:200,headers:{"Content-Type":"text/html"}}),{ok:false,ambiguous:true}],
    [Response.json({ok:true,id:randomUUID()}),{ok:false,ambiguous:true}],
    [Response.json({ok:false,code:"send_uncertain",retryable:false}),{ok:false,ambiguous:true,halt:true}],
    [Response.json({ok:false,code:"quota_exceeded",retryable:true}),{ok:false,ambiguous:false,quota:true}],
    [Response.json({ok:false,code:"busy",retryable:true}),{ok:false,ambiguous:false,retryAfterMs:5000}],
    [Response.json({ok:false,code:"not_configured",retryable:true}),{ok:false,ambiguous:false,retryAfterMs:300000}],
    [Response.json({ok:false,code:"unauthorized",retryable:false}),{ok:false,ambiguous:false,permanent:true}],
    [Response.json({ok:false,code:"expired_request",retryable:false}),{ok:false,ambiguous:false,permanent:true}],
    [Response.json({ok:false,code:"invalid_payload",retryable:false}),{ok:false,ambiguous:false,permanent:true}],
    [Response.json({ok:true,id:args.id}),{ok:true,messageId:args.id}]
   ]){
     globalThis.fetch=async()=>response;
     const out=await sendGoogleAppsScriptEmail(cfg,args);
     for(const [k,v] of Object.entries(expected))assert.equal(out[k],v,k);
   }
 }finally{globalThis.fetch=original}
});
test("adapter accepts legacy exact and per-booking subjects, rejects arbitrary text and header injection",async()=>{
 const original=globalThis.fetch;let calls=0;
 try{
   globalThis.fetch=async()=>{calls++;return Response.json({ok:true,id:args.id})};
   assert((await sendGoogleAppsScriptEmail(cfg,args)).ok);
   assert((await sendGoogleAppsScriptEmail(cfg,{...args,subject:"Santino’s | Tu turno está confirmado"})).ok);
   for(const subject of ["Fixture",args.subject+"\n",args.subject+"A","Santino’s | Tu turno está confirmado · SNT-1234567G"]){
     const r=await sendGoogleAppsScriptEmail(cfg,{...args,subject});assert(!r.ok&&r.permanent&&!r.ambiguous);
   }
   assert.equal(calls,2);
 }finally{globalThis.fetch=original}
});
