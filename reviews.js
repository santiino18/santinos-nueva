// Independent review store: no payments, identity, or agenda tables are copied.
// Public access is mediated by the client worker; owner operations by NuevaAgenda.
const TTL=14*86400000, PAGE=12;
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
const hash=async v=>hex(await crypto.subtle.digest("SHA-256",enc.encode(v)));
const token=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const keyOK=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const json=(body,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
const err=(error,status=400)=>json({error},status);
const reasons=new Set(["spam","abuso","datos_privados","tema_ajeno"]);
const pii=v=>/(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|https?:\/\/|www\.|(?:^|\s)@[\p{L}\d_]|(?:\+?\d[ ().-]*){7,}|\b[\d]{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b)/iu.test(v);
export function eligibleReviewAppointment(t,m,now=Date.now()){
  if(!t||t.status!=="done"||m&&(m.mode!=="live"||m.state!=="paid"))return false;
  // Rosario local time; no daily appointment information is sent to the reviews store.
  const end=Date.parse(t.day+"T00:00:00-03:00")+(t.start+t.duration)*60000;
  return Number.isFinite(end)&&end<=now;
}
export function validateReview(p){
  if(!p||typeof p!=="object"||Array.isArray(p))return null;
  if(!Number.isFinite(p.rating)||p.rating<1||p.rating>5||!Number.isInteger(p.rating*2))return null;
  if(typeof p.comment!=="string"||p.name!==undefined&&typeof p.name!=="string")return null;
  const name=(p.name||"").trim().normalize("NFC"),comment=p.comment.trim().normalize("NFC");
  if(name.length>32||name&&!/^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u.test(name))return null;
  if(comment.length<2||comment.length>600||/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(comment)||pii(comment)||/<[\s\S]*>/u.test(comment))return null;
  return {rating2:p.rating*2,name,comment};
}
export const reviewStub=env=>env.REVIEWS.get(env.REVIEWS.idFromName("santino-reviews-v1"));
export async function reviewRequest(env,path,p,headers={}){
  try{return await reviewStub(env).fetch(new Request("https://reviews.internal"+path,{method:p===undefined?"GET":"POST",headers:{"Content-Type":"application/json",...headers},body:p===undefined?undefined:JSON.stringify(p)}));}
  catch{return err("Opiniones temporalmente no disponibles.",503)}
}

export class SantinoReviews {
  constructor(ctx){
    this.ctx=ctx;this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS invitations(appointment TEXT PRIMARY KEY,digest TEXT UNIQUE NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,appointment TEXT UNIQUE NOT NULL,rating2 INTEGER NOT NULL CHECK(rating2 BETWEEN 2 AND 10),name TEXT NOT NULL,comment TEXT NOT NULL,created INTEGER NOT NULL,visible INTEGER NOT NULL DEFAULT 1,reason TEXT NOT NULL DEFAULT '')");
    this.sql.exec("CREATE INDEX IF NOT EXISTS reviews_visible ON reviews(visible,created,id)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS review_moderation(id TEXT PRIMARY KEY,review_id TEXT NOT NULL,action TEXT NOT NULL,reason TEXT NOT NULL,created INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS review_rate(k TEXT PRIMARY KEY,hits INTEGER NOT NULL,expires INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS review_meta(k TEXT PRIMARY KEY,v TEXT NOT NULL)");
    this.sql.exec("INSERT OR IGNORE INTO review_meta VALUES('rate_salt',?)",token());
    this.salt=this.row("SELECT v FROM review_meta WHERE k='rate_salt'").v;
  }
  rows(q,...p){return this.sql.exec(q,...p).toArray()}
  row(q,...p){return this.rows(q,...p)[0]||null}
  run(q,...p){return this.sql.exec(q,...p).rowsWritten}
  tx(fn){return this.ctx.storage.transactionSync(fn)}
  async limit(ip,area,max,now=Date.now()){
    const k=await hash(this.salt+"|"+area+"|"+String(ip||"unknown").slice(0,100));
    return this.tx(()=>{
      this.run("DELETE FROM review_rate WHERE expires<=?",now);
      this.run("INSERT INTO review_rate VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET hits=hits+1",k,now+900000);
      return this.row("SELECT hits FROM review_rate WHERE k=?",k).hits<=max;
    });
  }
  list(u,owner=false){
    const raw=u.searchParams.get("page")||"1";
    if(!/^\d{1,4}$/.test(raw)||Number(raw)<1)return err("Página inválida.");
    const page=Number(raw),where=owner?"":" WHERE visible=1";
    const count=Number(this.row("SELECT COUNT(*) AS n FROM reviews"+where).n);
    const visible=this.rows("SELECT rating2,COUNT(*) AS n FROM reviews WHERE visible=1 GROUP BY rating2 ORDER BY rating2 DESC");
    const total=visible.reduce((a,r)=>a+Number(r.n),0);
    const average=total?visible.reduce((a,r)=>a+Number(r.n)*r.rating2/2,0)/total:null;
    const items=this.rows("SELECT rating2,name,comment"+(owner?",id,created,visible,reason":"")+" FROM reviews"+where+" ORDER BY created DESC,id DESC LIMIT ? OFFSET ?",PAGE,(page-1)*PAGE)
      .map(({rating2,...r})=>({...r,rating:rating2/2}));
    return json({ok:true,count:total,average,distribution:Array.from({length:9},(_,i)=>({rating:5-i/2,count:Number(visible.find(r=>r.rating2===10-i)?.n||0)})),items,page,hasMore:page*PAGE<count});
  }
  async issue(p){
    if(!uuid(p.appointment))return err("Turno inválido.");
    if(!await this.limit("owner","issue",30))return err("Esperá antes de generar más enlaces.",429);
    const raw=token(),digest=await hash(raw),expires=Date.now()+TTL;
    return this.tx(()=>{
      if(this.row("SELECT 1 FROM reviews WHERE appointment=?",p.appointment))return err("Este turno ya tiene una opinión.",409);
      // A new link rotates an unconsumed link. The plaintext token is never persisted.
      this.run("INSERT INTO invitations VALUES(?,?,?,0) ON CONFLICT(appointment) DO UPDATE SET digest=excluded.digest,expires=excluded.expires,used=0",p.appointment,digest,expires);
      return json({ok:true,token:raw,expires},201);
    });
  }
  async submit(p,ip){
    if(!await this.limit(ip,"submit",12))return err("Demasiados intentos. Probá dentro de unos minutos.",429);
    if(!keyOK(p.token))return err("Enlace inválido, vencido o ya utilizado.",409);
    const review=validateReview(p);
    if(!review)return err("Elegí una puntuación de 1 a 5, un alias opcional y un comentario sin datos personales, de 2 a 600 caracteres.");
    const digest=await hash(p.token);
    return this.tx(()=>{
      const t=this.row("SELECT appointment,expires,used FROM invitations WHERE digest=?",digest);
      const now=Date.now();
      if(!t||t.used||t.expires<=now||this.row("SELECT 1 FROM reviews WHERE appointment=?",t.appointment))return err("Enlace inválido, vencido o ya utilizado.",409);
      const id=crypto.randomUUID();
      if(this.run("UPDATE invitations SET used=1 WHERE digest=? AND used=0 AND expires>?",digest,now)!==1)return err("Enlace inválido, vencido o ya utilizado.",409);
      this.run("INSERT INTO reviews(id,appointment,rating2,name,comment,created) VALUES(?,?,?,?,?,?)",id,t.appointment,review.rating2,review.name,review.comment,now);
      return json({ok:true,id},201);
    });
  }
  moderate(p){
    if(!uuid(p.id)||!["hide","restore"].includes(p.action)||p.action==="hide"&&!reasons.has(p.reason))return err("Motivo de moderación inválido.");
    return this.tx(()=>{
      const reason=p.action==="restore"?"":p.reason;
      if(this.run("UPDATE reviews SET visible=?,reason=? WHERE id=?",p.action==="restore"?1:0,reason,p.id)!==1)return err("Opinión no encontrada.",404);
      this.run("INSERT INTO review_moderation VALUES(?,?,?,?,?)",crypto.randomUUID(),p.id,p.action,reason,Date.now());
      return json({ok:true});
    });
  }
  async fetch(req){
    try{
      const u=new URL(req.url),path=u.pathname;
      // These paths are private DO entrypoints, never forwarded arbitrarily from internet paths.
      if(req.method==="GET"&&path==="/public")return this.list(u,false);
      if(req.method==="GET"&&path==="/all")return this.list(u,true);
      if(req.method!=="POST")return err("Ruta no disponible.",404);
      const raw=await req.text();
      if(raw.length>4000)return err("Solicitud demasiado grande.",413);
      let p;try{p=JSON.parse(raw)}catch{return err("Datos incorrectos.")}
      if(!p||typeof p!=="object"||Array.isArray(p))return err("Datos incorrectos.");
      if(path==="/issue")return await this.issue(p);
      if(path==="/submit")return await this.submit(p,req.headers.get("cf-connecting-ip"));
      if(path==="/moderate")return this.moderate(p);
      return err("Ruta no disponible.",404);
    }catch{return err("Opiniones temporalmente no disponibles.",503)}
  }
}
