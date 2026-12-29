import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {register} from "node:module";
import {test} from "node:test";
register("./html-loader.mjs",import.meta.url);
const {SantinoReviews,NuevaAgenda,default:worker}=await import("../worker-acceso.js");
const {eligibleReviewAppointment,validateReview}=await import("../reviews.js");

function storage(){
 const db=new DatabaseSync(":memory:");
 return {db,sql:{exec(q,...a){const s=db.prepare(q);if(/^(SELECT|PRAGMA|WITH)/i.test(q.trim()))return {toArray:()=>s.all(...a),rowsWritten:0};const r=s.run(...a);return {toArray:()=>[],rowsWritten:Number(r.changes)}}},
 transactionSync(fn){db.exec("BEGIN IMMEDIATE");try{const r=fn();db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}},
 async getAlarm(){return null},async setAlarm(){},async deleteAlarm(){}};
}
const ctx=storage=>({storage,getWebSockets:()=>[]});
function request(url,p,headers={}){return new Request(url,{method:p===undefined?"GET":"POST",headers:{"Content-Type":"application/json",...headers},body:p===undefined?undefined:JSON.stringify(p)})}
function harness(){
 const rs=storage(),reviews=new SantinoReviews(ctx(rs)),as=storage(),origin="https://test.owner.example";
 let reviewsDown=false;
 const env={OWNER_PASSWORD:"local-test-password-only",REVIEWS:{idFromName:x=>x,get:()=>({fetch:req=>{if(reviewsDown)throw Error("offline fixture");return reviews.fetch(req)}})}};
 const agenda=new NuevaAgenda(ctx(as),env);
 env.AGENDA={idFromName:x=>x,get:()=>({fetch:req=>agenda.fetch(req)})};
 const call=(path,p,cookie,extra={})=>worker.fetch(request(origin+path,p,{origin,cookie:cookie||"","cf-connecting-ip":"203.0.113.2",...extra}),env);
 return {rs,as,agenda,reviews,env,call,down:()=>{reviewsDown=true},r:(path,p,ip="203.0.113.3")=>reviews.fetch(request("https://reviews.internal"+path,p,{"cf-connecting-ip":ip}))};
}
async function login(h){const r=await h.call("/api/login",{role:"owner",password:h.env.OWNER_PASSWORD});assert.equal(r.status,200);return r.headers.get("Set-Cookie").split(";")[0]}
function insert(h,status="done",day="2020-01-01"){
 const id=crypto.randomUUID();h.as.db.prepare("INSERT INTO appointments(id,barber,service,service_name,price,duration,day,start,customer,phone,status,created,commission) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(id,"fixture","corte","Fixture",1,40,day,600,"TEST ONLY","0000000",status,1,50);return id;
}
async function issue(h,id,cookie){const r=await h.call("/api/reviews/issue",{id,confirmedReal:true},cookie);assert.equal(r.status,201);const b=await r.json();return b.link.split("#opinar=")[1]}
const valid=(token,rating=4.5)=>({token,rating,name:"Prueba",comment:"Un comentario de prueba."});
test("eligibility: terminal completed real appointment; excludes test, other statuses, unpaid and future",()=>{
 const t={status:"done",day:"2020-01-01",start:600,duration:40};
 assert(eligibleReviewAppointment(t,null));assert(eligibleReviewAppointment(t,{mode:"live",state:"paid"}));
 for(const status of ["pending","booked","absent","expired","cancelled"])assert(!eligibleReviewAppointment({...t,status},null));
 assert(!eligibleReviewAppointment(t,{mode:"test",state:"paid"}));assert(!eligibleReviewAppointment(t,{mode:"live",state:"checkout"}));assert(!eligibleReviewAppointment({...t,day:"2099-01-01"},null));
});
test("strict rating half steps, long or malformed text, email/phone/tag rejected; accented aliases",()=>{
 for(const rating of [0,0.5,5.5,2.1,"4",null])assert.equal(validateReview({...valid(""),rating}),null);
 for(const rating of [1,1.5,2,2.5,3,3.5,4,4.5,5])assert(validateReview({...valid(""),rating,name:"Tomás"}));
 for(const comment of ["", "a".repeat(601),"escribí a test@example.com","tel 341 000 0000","<img onerror=alert(1)>","https://example.com","@usuario"])assert.equal(validateReview({...valid(""),comment}),null);
});
test("owner authentication + origin + real-confirmation; done only, test excluded; no changes to appointments",async()=>{
 const h=harness(),done=insert(h),pending=insert(h,"pending"),cookie=await login(h);
 assert.equal((await h.call("/api/reviews/issue",{id:done,confirmedReal:true})).status,401);
 assert.equal((await h.call("/api/reviews/issue",{id:done,confirmedReal:true},cookie,{origin:"https://evil.example"})).status,403);
 assert.equal((await h.call("/api/reviews/issue",{id:done},cookie)).status,400);
 assert.equal((await h.call("/api/reviews/issue",{id:pending,confirmedReal:true},cookie)).status,403);
 h.agenda.mpInfo=()=>({mode:"test",state:"test_paid"});
 assert.equal((await h.call("/api/reviews/issue",{id:done,confirmedReal:true},cookie)).status,403);
 h.agenda.mpInfo=()=>null;
 const before=h.as.db.prepare("SELECT * FROM appointments").all();const token=await issue(h,done,cookie);
 assert.match(token,/^[a-f0-9]{64}$/);
 const invite=h.rs.db.prepare("SELECT * FROM invitations").get();
 assert.notEqual(invite.digest,token);assert.equal(invite.digest.length,64);
 assert.deepEqual(h.as.db.prepare("SELECT * FROM appointments").all(),before);
 assert.equal((await h.call("/api/reviews/owner")).status,401);
 assert.equal((await h.call("/api/reviews/moderate",{id:crypto.randomUUID(),action:"hide",reason:"spam"})).status,401);
});
test("token rotation, expiry and invalid input cannot consume an invitation",async()=>{
 const h=harness(),id=insert(h),cookie=await login(h);
 const old=await issue(h,id,cookie),current=await issue(h,id,cookie);assert.notEqual(old,current);
 assert.equal((await h.r("/submit",valid(old))).status,409);
 assert.equal((await h.r("/submit",{...valid(current),rating:3.2})).status,400);
 assert.equal((await h.r("/submit",{...valid(current),comment:"escribime a a@b.com"})).status,400);
 h.rs.db.prepare("UPDATE invitations SET expires=0 WHERE appointment=?").run(id);
 assert.equal((await h.r("/submit",valid(current))).status,409);
 const fresh=await issue(h,id,cookie);assert.equal((await h.r("/submit",valid(fresh,1))).status,201);
});
test("same-link concurrent requests consume exactly once; replay rejected, review unique, public records anonymized",async()=>{
 const h=harness(),id=insert(h),cookie=await login(h);const key=await issue(h,id,cookie);
 const r=await Promise.all([h.r("/submit",valid(key,4.5)),h.r("/submit",valid(key,1))]);assert.deepEqual(r.map(x=>x.status).sort(),[201,409]);
 assert.equal(h.rs.db.prepare("SELECT COUNT(*) n FROM reviews").get().n,1);
 assert.equal(h.rs.db.prepare("SELECT used FROM invitations").get().used,1);
 assert.equal((await h.r("/submit",valid(key))).status,409);
 assert.equal((await h.call("/api/reviews/issue",{id,confirmedReal:true},cookie)).status,409);
 const v=await (await h.r("/public")).json();assert.equal(v.count,1);assert.equal(v.items.length,1);
 assert.deepEqual(Object.keys(v.items[0]).sort(),["comment","name","rating"]);
 assert(!JSON.stringify(v).includes(id));assert(!JSON.stringify(v).includes(key));
});
test("rating aggregate reflects every valid score, moderation requires permitted reasons and records audit",async()=>{
 const h=harness(),cookie=await login(h);
 for(const rating of [1,4.5,5]){const k=await issue(h,insert(h),cookie);assert.equal((await h.r("/submit",valid(k,rating))).status,201)}
 const v=await (await h.r("/public")).json();assert.equal(v.count,3);assert.equal(v.average,3.5);assert.equal(v.distribution.find(d=>d.rating===1).count,1);
 const all=await (await h.call("/api/reviews/owner",undefined,cookie)).json();const target=all.items.find(d=>d.rating===1).id;
 assert.equal((await h.call("/api/reviews/moderate",{id:target,action:"hide",reason:"low_rating"},cookie)).status,400);
 assert.equal((await h.call("/api/reviews/moderate",{id:target,action:"hide",reason:"spam"},cookie)).status,200);
 assert.equal((await (await h.r("/public")).json()).count,2);
 assert.equal((await h.call("/api/reviews/moderate",{id:target,action:"restore"},cookie)).status,200);
 assert.equal((await (await h.r("/public")).json()).average,3.5);
 assert.equal(h.rs.db.prepare("SELECT COUNT(*) n FROM review_moderation").get().n,2);
});
test("failure of review store does not prevent public agenda/dashboard; empty state no fiction; owner HTML includes UI",async()=>{
 const h=harness(),cookie=await login(h);
 const empty=await (await h.r("/public")).json();assert.equal(empty.average,null);assert.equal(empty.count,0);assert.deepEqual(empty.items,[]);
 const page=await (await h.call("/")).text();assert(page.includes('id="owner-review-box"'));assert(page.includes('data-review-link='));
 h.down();
 assert.equal((await h.call("/api/reviews/owner",undefined,cookie)).status,503);
 assert.equal((await h.call("/api/public")).status,200);
 assert.equal((await h.call("/api/dashboard",undefined,cookie)).status,200);
});
test("per-IP rate limit: repeated invalid submissions capped",async()=>{
 const h=harness();for(let i=0;i<12;i++)assert.equal((await h.r("/submit",valid("bad"))).status,409);
 assert.equal((await h.r("/submit",valid("bad"))).status,429);
});
test("failed review insert rolls back token consumption; retry remains possible",async()=>{
 const h=harness(),cookie=await login(h),id=insert(h),key=await issue(h,id,cookie);
 h.rs.db.exec("CREATE TRIGGER fail_review BEFORE INSERT ON reviews BEGIN SELECT RAISE(ABORT,'fixture insert failure'); END");
 assert.equal((await h.r("/submit",valid(key))).status,503);
 assert.equal(h.rs.db.prepare("SELECT used FROM invitations WHERE appointment=?").get(id).used,0);
 h.rs.db.exec("DROP TRIGGER fail_review");
 assert.equal((await h.r("/submit",valid(key))).status,201);
});
