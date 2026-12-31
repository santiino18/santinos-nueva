import assert from "node:assert/strict";
import {closureReason} from "../closures.js";
import { DatabaseSync } from "node:sqlite";
import { register } from "node:module";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";

register("./html-loader.mjs", import.meta.url);

const { default: ownerWorker, NuevaAgenda } = await import(new URL("../worker-acceso.js", import.meta.url));
const { serve } = await import(new URL("../routing.js", import.meta.url));
const { serveAsset } = await import(new URL("../assets.js", import.meta.url));
const { CONFIRMATION_SUBJECT, confirmationSubject, buildConfirmationEmail, BREVO_IDEMPOTENCY_WINDOW_MS } = await import(new URL("../email.js", import.meta.url));

// Synthetic test-only placeholders (never real credentials or personal data)
const OWNER_PASS = "test-owner-" + "x".repeat(16);
const MP_LIVE_TOKEN = "APP_USR-" + "0".repeat(32);
const MP_TEST_TOKEN = "TEST-" + "0".repeat(32);
const MP_SECRET = "mp-webhook-test-secret-" + "0".repeat(16);
const BREVO_KEY = "brevo-test-key-" + "0".repeat(24);
const BREVO_SENDER = "noreply@santinos.example";
const CLIENT_ORIGIN = "https://clientes.santinos.example";
const OWNER_ORIGIN = "https://dueno.santinos.example";

function makeStorage() {
  const db = new DatabaseSync(":memory:");
  let alarmAt = null;
  const sql = {
    exec(query, ...params) {
      const q = query.trim();
      const stmt = db.prepare(q);
      if (/^(SELECT|PRAGMA|WITH)\b/i.test(q)) {
        return { toArray: () => stmt.all(...params), rowsWritten: 0 };
      }
      const res = stmt.run(...params);
      return { toArray: () => [], rowsWritten: Number(res.changes || 0) };
    }
  };
  return {
    db,
    sql,
    transactionSync(fn) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const out = fn();
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    async getAlarm() { return alarmAt; },
    async setAlarm(ts) { alarmAt = ts; },
    async deleteAlarm() { alarmAt = null; }
  };
}

function makeCtx(storage) {
  const bg = [];
  const sockets = [];
  return {
    storage,
    bg,
    waitUntil(p) { bg.push(Promise.resolve(p)); },
    async flush() {
      while (bg.length) {
        const batch = bg.splice(0, bg.length);
        await Promise.all(batch);
      }
    },
    acceptWebSocket(ws) { sockets.push(ws); },
    getWebSockets() { return sockets; }
  };
}

// Simulated Mercado Pago Orders API & Brevo Transactional Email API
const mpOrders = new Map();
const mpCalls = [];
let mpModeSim = "live";
let mpForceNetworkError = false;
let mpDropCreateResponseAfterAccept = false;
let mpForceCancelDenied = false;
let mpSearchReturnEmpty = false;
let mpRetryPostStatus = 0;
let mpPostGate=null,mpGetGate=null,brevoDelay=0,brevoActive=0,brevoMaxActive=0;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const latch=()=>{let release;const promise=new Promise(r=>{release=r});return {promise,release}};
async function until(test){const end=Date.now()+3000;while(!test()){if(Date.now()>end)throw Error("fixture timeout");await delay(1)}}

const brevoPostCalls = [];
const brevoDelivered = [];
let brevoEventRows=[],brevoEventStatus=200,brevoEventCalls=0;
const brevoIdemMap = new Map(); // idempotencyKey -> acceptedAt
let brevoSearchCalls = 0;
let brevoStatus = 201;
let brevoNetworkFail = false;
let brevoAcceptThenDrop = false;
let brevoAcceptThen503 = false;
let brevoHideFromLogs = false;
let brevoSearchFail = false;

const GOOGLE_URL_FIXTURE="https://script.google.com/macros/s/FIXTUREDEPLOYMENTID0000/exec",GOOGLE_SECRET_FIXTURE="fixture-google-signing-key-"+"x".repeat(32);
const googleEnv=overrides=>({EMAIL_PROVIDER:"google_apps_script",GOOGLE_MAIL_WEBAPP_URL:GOOGLE_URL_FIXTURE,GOOGLE_MAIL_SHARED_SECRET:GOOGLE_SECRET_FIXTURE,...overrides});
let googleMode="ok",googlePosts=[],googleDelivered=new Map(),googleRedirects=new Map();
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if(u===GOOGLE_URL_FIXTURE){
    assert.equal(init.method,"POST");assert.equal(init.redirect,"manual");
    const body=JSON.parse(init.body),v=JSON.parse(body.payload);
    assert.equal(body.signature,crypto.createHmac("sha256",GOOGLE_SECRET_FIXTURE).update(body.payload).digest("hex"));
    assert.match(v.id,/^[a-f0-9-]{36}$/i);assert.ok(Math.abs(Date.now()-v.ts)<30000);
    assert.deepEqual(Object.keys(v),["id","ts","to","subject","html","text","name"]);assert.equal(v.name,"Santino’s Barbería");
    googlePosts.push(v);
    if(googleMode==="quota")return Response.json({ok:false,code:"quota_exceeded",retryable:true});
    if(googleMode==="uncertain")return Response.json({ok:false,code:"send_uncertain",retryable:false});
    if(googleMode==="wrong_id")return Response.json({ok:true,id:crypto.randomUUID()});
    if(!googleDelivered.has(v.id))googleDelivered.set(v.id,v);
    if(googleMode==="drop"){googleMode="ok";throw Error("Mock response dropped after acceptance");}
    if(googleMode==="redirect"){
      const url="https://script.googleusercontent.com/macros/echo?fixture="+v.id;
      googleRedirects.set(url,v.id);return new Response(null,{status:302,headers:{Location:url}});
    }
    return Response.json({ok:true,id:v.id});
  }
  if(googleRedirects.has(u)){
    assert.equal(init.method,"GET");assert.equal(init.body,undefined);assert.deepEqual(init.headers,{accept:"application/json"});
    assert.equal(init.redirect,"error");return Response.json({ok:true,id:googleRedirects.get(u)});
  }
  if (u.startsWith("https://api.mercadopago.com/")) {
    const parsed = new URL(u);
    const path = parsed.pathname + parsed.search;
    const method = init.method || "GET";
    const headers = init.headers || {};
    mpCalls.push({ method, path: parsed.pathname, search: parsed.search, headers, body: init.body ? JSON.parse(init.body) : undefined });
    assert.equal(init.redirect, "error", "mpFetch must pass redirect: 'error'");
    if (mpForceNetworkError) throw new TypeError("Simulated MP network error");

    if (method === "POST" && parsed.pathname === "/v1/orders") {
      if(mpPostGate)await mpPostGate;
      const idem = headers["X-Idempotency-Key"];
      assert.ok(idem, "Create order must include X-Idempotency-Key");
      const existing = [...mpOrders.values()].find((o) => o._idem === idem);
      if (mpRetryPostStatus && (existing || mpCalls.filter((c) => c.method === "POST" && c.path === "/v1/orders").length > 1)) {
        return new Response(JSON.stringify({ error: "auth_error" }), { status: mpRetryPostStatus });
      }
      if (existing) return new Response(JSON.stringify(existing), { status: 200 });
      const body = JSON.parse(init.body);
      const id = (mpModeSim === "test" ? "ORDTST" : "ORD") + crypto.randomBytes(10).toString("hex").toUpperCase();
      const order = {
        id,
        _idem: idem,
        type: body.type,
        processing_mode: body.processing_mode,
        currency: "ARS",
        total_amount: body.total_amount,
        total_paid_amount: "0.00",
        external_reference: body.external_reference,
        status: "created",
        status_detail: "created",
        checkout_url: `https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=${id}`,
        created_date: new Date().toISOString(),
        last_updated_date: new Date().toISOString(),
        transactions: { payments: [] }
      };
      mpOrders.set(id, order);
      if (mpDropCreateResponseAfterAccept) {
        mpDropCreateResponseAfterAccept = false;
        throw new TypeError("Simulated dropped response after MP accepted order");
      }
      return new Response(JSON.stringify(order), { status: 201 });
    }
    if (method === "GET" && parsed.pathname === "/v1/orders") {
      const begin = parsed.searchParams.get("begin_date");
      const end = parsed.searchParams.get("end_date");
      const extRef = parsed.searchParams.get("external_reference");
      assert.ok(begin && end, "Search orders requires begin_date and end_date");
      const bMs = Date.parse(begin), eMs = Date.parse(end);
      assert.ok(Number.isFinite(bMs) && Number.isFinite(eMs), "Dates must be RFC3339");
      assert.ok(eMs >= bMs && eMs - bMs <= 30 * 86400000, "Date range must be <= 30 days");
      if (mpSearchReturnEmpty) {
        return new Response(JSON.stringify({ data: [], paging: { total: "0", total_pages: "0", offset: "0", limit: "10" } }), { status: 200 });
      }
      const data = [...mpOrders.values()].filter((o) => !extRef || o.external_reference === extRef);
      return new Response(JSON.stringify({ data, paging: { total: String(data.length), total_pages: "1", offset: "0", limit: "10" } }), { status: 200 });
    }
    const mGet = parsed.pathname.match(/^\/v1\/orders\/([^/]+)$/);
    if (method === "GET" && mGet) {
      if(mpGetGate)await mpGetGate;
      const o = mpOrders.get(decodeURIComponent(mGet[1]));
      if (!o) return new Response(JSON.stringify({ error: "order_not_found" }), { status: 404 });
      return new Response(JSON.stringify(o), { status: 200 });
    }
    const mCancel = parsed.pathname.match(/^\/v1\/orders\/([^/]+)\/cancel$/);
    if (method === "POST" && mCancel) {
      assert.ok(headers["X-Idempotency-Key"], "Cancel order must include X-Idempotency-Key");
      assert.equal(init.body, undefined, "Cancel order must not send a request body");
      const o = mpOrders.get(decodeURIComponent(mCancel[1]));
      if (!o) return new Response(JSON.stringify({ error: "order_not_found" }), { status: 404 });
      if (mpForceCancelDenied || o.status === "processing" || o.status === "processed") {
        return new Response(JSON.stringify({ error: "cannot_cancel_order" }), { status: 409 });
      }
      o.status = "canceled";
      o.status_detail = "canceled_transaction";
      o.last_updated_date = new Date(Date.now() + 50).toISOString();
      return new Response(JSON.stringify(o), { status: 200 });
    }
    throw new Error("Unexpected MP call: " + method + " " + path);
  }
  if(u.startsWith("https://api.brevo.com/v3/smtp/statistics/events?")){
    brevoEventCalls++;
    assert.equal(init.headers["api-key"],BREVO_KEY);assert.equal(init.redirect,"error");
    if(brevoEventStatus!==200)return new Response("{}",{status:brevoEventStatus,headers:{"retry-after":"120"}});
    return Response.json({events:brevoEventRows});
  }
  if (u === "https://api.brevo.com/v3/smtp/email") {
    const body = JSON.parse(init.body);
    assert.equal(init.headers["api-key"], BREVO_KEY);
    assert.equal(init.redirect, "error", "sendBrevoEmail must pass redirect: 'error'");
    brevoPostCalls.push(body);
    if(brevoDelay){brevoActive++;brevoMaxActive=Math.max(brevoMaxActive,brevoActive);await delay(brevoDelay);brevoActive--}
    if (brevoNetworkFail) throw new TypeError("Simulated Brevo timeout");
    if (brevoStatus >= 400) {
      return new Response(JSON.stringify({ code: "error", message: "provider error" }), { status: brevoStatus });
    }
    const idemKey = body.headers?.idempotencyKey;
    if (idemKey) {
      const prevAt = brevoIdemMap.get(idemKey);
      if (prevAt && Date.now() - prevAt < 30 * 60000) {
        return new Response(JSON.stringify({ code: "duplicate_parameter", message: "Duplicate idempotencyKey" }), { status: 400 });
      }
      brevoIdemMap.set(idemKey, Date.now());
    }
    const messageId = `<msg-${brevoDelivered.length + 1}@brevo.example>`;
    brevoDelivered.push({
      messageId,
      uuid: crypto.randomUUID(),
      email: body.to[0].email,
      subject: body.subject,
      tags: body.tags || [],
      date: new Date().toISOString(),
      body: body.htmlContent
    });
    if (brevoAcceptThenDrop) {
      brevoAcceptThenDrop = false;
      throw new TypeError("Simulated TCP drop after Brevo accepted email");
    }
    if (brevoAcceptThen503) {
      brevoAcceptThen503 = false;
      return new Response(JSON.stringify({ code: "service_unavailable", message: "Accepted then 503" }), { status: 503 });
    }
    return new Response(JSON.stringify({ messageId }), { status: brevoStatus });
  }
  if (u.startsWith("https://api.brevo.com/v3/smtp/emails")) {
    brevoSearchCalls++;
    assert.equal(init.headers["api-key"], BREVO_KEY);
    assert.equal(init.redirect, "error", "reconcileBrevoEmail must pass redirect: 'error'");
    if (brevoSearchFail) throw new TypeError("Simulated Brevo search error");
    const parsed = new URL(u);
    if (parsed.pathname === "/v3/smtp/emails") {
      const email = (parsed.searchParams.get("email") || "").toLowerCase();
      const items = brevoHideFromLogs ? [] : brevoDelivered
        .filter((m) => m.email.toLowerCase() === email)
        .map(({ messageId, uuid, email: em, subject, tags, date }) => ({ messageId, uuid, email: em, subject, tags, date }));
      return new Response(JSON.stringify({ transactionalEmails: items }), { status: 200 });
    }
    const mDetail = parsed.pathname.match(/^\/v3\/smtp\/emails\/([^/]+)$/);
    if (mDetail) {
      const found = brevoHideFromLogs ? null : brevoDelivered.find((m) => m.uuid === decodeURIComponent(mDetail[1]));
      if (!found) return new Response("{}", { status: 404 });
      return new Response(JSON.stringify({ email: found.email, subject: found.subject, body: found.body, date: found.date }), { status: 200 });
    }
  }
  return realFetch(url, init);
};

async function signWebhook(orderId, requestId = crypto.randomUUID(), ts = String(Math.floor(Date.now() / 1000))) {
  const manifest = `id:${orderId.toLowerCase()};request-id:${requestId};ts:${ts};`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(MP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(manifest));
  const v1 = Buffer.from(sigBuf).toString("hex");
  return { requestId, signature: `ts=${ts},v1=${v1}` };
}

function makeEnv(overrides = {}) {
  return {
    OWNER_PASSWORD: OWNER_PASS,
    MP_MODE: "live",
    MP_ACCESS_TOKEN: MP_LIVE_TOKEN,
    MP_WEBHOOK_SECRET: MP_SECRET,
    BREVO_API_KEY: BREVO_KEY,
    BREVO_SENDER_EMAIL: BREVO_SENDER,
    ...overrides
  };
}

function createHarness(envOverrides = {}) {
  const storage = makeStorage();
  const ctx = makeCtx(storage);
  const env = makeEnv(envOverrides);
  const doObj = new NuevaAgenda(ctx, env);
  env.AGENDA = {
    idFromName: () => "id",
    get: () => ({ fetch: (req) => doObj.fetch(req) })
  };

  async function call(site, path, { method = "GET", body, cookie, headers = {}, ip = "203.0.113.10" } = {}) {
    const origin = site === "owner" ? OWNER_ORIGIN : CLIENT_ORIGIN;
    const h = new Headers({ "cf-connecting-ip": ip, ...headers });
    if (method === "POST" && path !== "/api/mp/webhook") {
      h.set("Origin", origin);
      h.set("Content-Type", "application/json");
    }
    if (cookie) h.set("Cookie", cookie);
    const req = new Request(origin + path, {
      method,
      headers: h,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const res = await (site === "owner" ? ownerWorker.fetch(req, env) : serve(req, env, "client", "<html>ok</html>"));
    await ctx.flush();
    return res;
  }

  async function ownerCookie() {
    const res = await call("owner", "/api/login", { method: "POST", body: { role: "owner", password: OWNER_PASS }, ip: "198.51.100.1" });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie").split(";")[0];
  }

  async function seedBarber(cookie, name = "Barbero Uno") {
    const res = await call("owner", "/api/staff", {
      method: "POST",
      cookie,
      body: {
        name,
        password: "test-barber-password-2026",
        commission: 50,
        opening: 600,
        closing: 1140,
        sat_opening: 570,
        saturday: 1110,
        days: [2, 3, 4, 5, 6],
        active: true,
        specialty: "Degradés"
      }
    });
    const j = await res.json();
    assert.equal(res.status, 200, JSON.stringify(j));
    return j.id;
  }

  function nextOpenDay(offsetDays = 3) {
    const d = new Date(Date.now() - 10800000 + offsetDays * 86400000);
    while (![2, 3, 4, 5, 6].includes(d.getUTCDay())||closureReason(d.toISOString().slice(0,10))) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  async function sendMPWebhook(orderId) {
    const { requestId, signature } = await signWebhook(orderId);
    return call("owner", `/api/mp/webhook?data.id=${encodeURIComponent(orderId)}&type=order`, {
      method: "POST",
      body: { type: "order", data: { id: orderId } },
      headers: { "Content-Type": "application/json", "x-request-id": requestId, "x-signature": signature }
    });
  }

  return { storage, ctx, env, doObj, call, ownerCookie, seedBarber, nextOpenDay, sendMPWebhook };
}

function assertEmailHasNoPrices(body) {
  for (const field of [body.htmlContent, body.textContent, body.subject]) {
    assert.ok(!/\$\s*\d|\bARS\b|factura|comprobante de pago|recibo de pago/i.test(field), "Email leaked payment/price wording");
  }
}

const results = [];
async function test(name, fn) {
  mpOrders.clear();
  mpCalls.length = 0;
  brevoPostCalls.length = 0;
  brevoDelivered.length = 0;
  brevoIdemMap.clear();
  brevoSearchCalls = 0;
  brevoEventRows=[];brevoEventStatus=200;brevoEventCalls=0;
  mpModeSim = "live";
  mpForceNetworkError = false;
  mpDropCreateResponseAfterAccept = false;
  mpForceCancelDenied = false;
  mpSearchReturnEmpty = false;
  mpRetryPostStatus = 0;
  mpPostGate=mpGetGate=null;brevoDelay=brevoActive=brevoMaxActive=0;
  brevoStatus = 201;
  brevoNetworkFail = false;
  brevoAcceptThenDrop = false;
  brevoAcceptThen503 = false;
  brevoHideFromLogs = false;
  brevoSearchFail = false;
  googleMode="ok";googlePosts=[];googleDelivered.clear();googleRedirects.clear();
  await fn();
  results.push(name);
  console.log(`PASS: ${name}`);
}

// 0. wrangler.jsonc invariants
{
  const stripJsonc = (s) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const rawCfg = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const cfg = JSON.parse(stripJsonc(rawCfg));
  assert.ok(cfg.compatibility_flags?.includes("fetch_redirect_error"), "Missing fetch_redirect_error");
  assert.equal(cfg.keep_vars, true, "Missing keep_vars: true");
  assert.ok(!/APP_USR-|xkeysib-|BEGIN PRIVATE KEY/i.test(rawCfg), "Secret leaked in wrangler.jsonc");
  console.log("PASS: wrangler.jsonc invariants");
}

// 1. Static brand assets
await test("Assets /assets/logo.jpg and /assets/salon.jpg serve valid JPEGs", async () => {
  const logoRes = serveAsset("/assets/logo.jpg", "GET");
  assert.equal(logoRes.status, 200);
  assert.equal(logoRes.headers.get("Content-Type"), "image/jpeg");
  const logoBuf = new Uint8Array(await logoRes.arrayBuffer());
  assert.equal(logoBuf[0], 0xff);
  assert.equal(logoBuf[1], 0xd8);

  const salonRes = serveAsset("/assets/salon.jpg", "GET");
  assert.equal(salonRes.status, 200);
  assert.equal(salonRes.headers.get("Content-Type"), "image/jpeg");
  const salonBuf = new Uint8Array(await salonRes.arrayBuffer());
  assert.equal(salonBuf[0], 0xff);
  assert.equal(salonBuf[1], 0xd8);

  const headRes = serveAsset("/assets/logo.jpg", "HEAD");
  assert.equal(headRes.status, 200);
  assert.equal((await headRes.arrayBuffer()).byteLength, 0);
  assert.equal(serveAsset("/assets/logo.jpg", "POST").status, 405);
});

// 2. Live approved payment + duplicate webhook + Brevo idempotency header + .ics
await test("Approved LIVE payment confirms booking, sends 1 Brevo email (no prices), serves .ics", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const startRes = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "Cliente Uno", phone: "3415550101", email: "cliente1@example.com", request_id: crypto.randomUUID() }
  });
  assert.equal(startRes.status, 201);
  const started = await startRes.json();
  assert.equal(started.payment, "checkout");
  assert.equal(started.booking, "pending");
  assert.match(started.code, /^SNT-[A-F0-9]{8}$/);
  assert.equal(brevoDelivered.length, 0);

  const orderId = [...mpOrders.keys()][0];
  const order = mpOrders.get(orderId);
  order.status = "processed";
  order.status_detail = "accredited";
  order.total_paid_amount = "20000.00";
  order.last_updated_date = new Date(Date.now() + 1000).toISOString();

  const [w1, w2, s1] = await Promise.all([
    h.sendMPWebhook(orderId),
    h.sendMPWebhook(orderId),
    h.call("client", "/api/mp/status", { method: "POST", body: { lookup: started.lookup } })
  ]);
  assert.equal(w1.status, 200);
  assert.equal(w2.status, 200);
  assert.equal(s1.status, 200);

  const st = await (await h.call("client", "/api/mp/status", { method: "POST", body: { lookup: started.lookup } })).json();
  assert.equal(st.payment, "paid");
  assert.equal(st.booking, "booked");
  assert.equal(st.email_sent, true);
  assert.equal(st.recipient, undefined);

  assert.equal(brevoDelivered.length, 1);
  const post = brevoPostCalls[0];
  assert.equal(post.subject, confirmationSubject(started.code));
  assert.ok(/^[0-9a-f-]{36}$/i.test(post.headers?.idempotencyKey || ""), "Brevo call must include UUID idempotencyKey");
  assert.ok(post.tags.includes("santino-appt-" + started.reference), "Brevo call must include appointment tag");
  assertEmailHasNoPrices(post);

  const icsRes = await h.call("client", `/api/calendar.ics?turno=${started.lookup}`, { method: "GET" });
  assert.equal(icsRes.status, 200);
  const ics = await icsRes.text();
  assert.ok(ics.includes("BEGIN:VCALENDAR") && ics.includes(started.code) && ics.includes("\r\n"));

  const dash = await (await h.call("owner", `/api/dashboard?from=${day}&to=${day}`, { cookie })).json();
  assert.equal(dash.turns.length, 1);
  assert.equal(dash.turns[0].code, started.code);
  assert.equal(dash.turns[0].email_sent, true);
  assert.equal(dash.turns[0].paid, 20000);
});

// 3. Review Finding #1: strict isolation of test mode from agenda, stats, and emails
await test("Finding 1: TEST mode never books production agenda, never alters stats/alerts, and never sends emails", async () => {
  mpModeSim = "test";
  const h = createHarness({ MP_MODE: "test", MP_ACCESS_TOKEN: MP_TEST_TOKEN, MP_WEBHOOK_SECRET: "" });
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(4);

  const startRes = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "barba", day, start: 660, customer: "Sandbox User", phone: "3415550102", email: "sandbox@example.com", request_id: crypto.randomUUID() }
  });
  assert.equal(startRes.status, 201);
  const started = await startRes.json();
  const orderId = [...mpOrders.keys()][0];
  assert.ok(orderId.startsWith("ORDTST"));

  // Slot remains available for real agenda while test order is open
  const slotsWhilePending = await (await h.call("client", `/api/slots?barber=${barberId}&service=barba&day=${day}`)).json();
  assert.ok(slotsWhilePending.slots.includes(660), "Test order must not block production slot availability");

  // Email record is completely empty/none in test mode
  const mailRow = h.storage.db.prepare("SELECT recipient, state FROM booking_emails WHERE appointment=?").get(started.reference);
  assert.equal(mailRow.recipient, "");
  assert.equal(mailRow.state, "none");

  // Owner dashboard & AI metrics completely exclude the test order
  const dashBefore = await (await h.call("owner", `/api/dashboard?from=${day}&to=${day}`, { cookie })).json();
  assert.equal(dashBefore.turns.length, 0);
  assert.equal(dashBefore.currentTurns.length, 0);
  assert.equal(dashBefore.mpAlerts.length, 0);
  const aiBefore = h.doObj.aiContext("owner", { from: day, to: day }, { role: "owner", id: null });
  assert.equal(aiBefore.resumen.turnos, 0);
  assert.equal(aiBefore.resumen.pendientes, 0);

  // Approve test order
  const order = mpOrders.get(orderId);
  order.status = "processed";
  order.status_detail = "accredited";
  order.total_paid_amount = "15000.00";
  order.last_updated_date = new Date(Date.now() + 1000).toISOString();

  const st = await (await h.call("client", "/api/mp/status", { method: "POST", body: { lookup: started.lookup } })).json();
  assert.equal(st.payment, "test_paid");
  assert.equal(st.booking, "cancelled");
  assert.equal(st.email_sent, false);

  // Even forcing dispatchEmail directly must not send any email for test orders
  await h.doObj.dispatchEmail(started.reference);
  assert.equal(brevoPostCalls.length, 0);
  assert.equal(brevoDelivered.length, 0);

  const appt = h.storage.db.prepare("SELECT status, paid FROM appointments WHERE id=?").get(started.reference);
  assert.equal(appt.status, "cancelled");
  assert.equal(appt.paid, 0);

  const dashAfter = await (await h.call("owner", `/api/dashboard?from=${day}&to=${day}`, { cookie })).json();
  assert.equal(dashAfter.turns.length, 0);
  assert.equal(dashAfter.mpAlerts.length, 0);
  const aiAfter = h.doObj.aiContext("owner", { from: day, to: day }, { role: "owner", id: null });
  assert.equal(aiAfter.resumen.turnos, 0);
  assert.equal(aiAfter.resumen.confirmados, 0);
  assert.equal(aiAfter.resumen.cancelados, 0);
  assert.equal(aiAfter.resumen.cobrado, 0);
});

// 4. Review Finding #2A: uncertain creation recovered by external_reference before release
await test("Finding 2A: Dropped /v1/orders response keeps slot held in expire() and recovers via external_reference in cancelMP()", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  mpDropCreateResponseAfterAccept = true;
  const r1 = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "Drop Create", phone: "3415550103", email: "DROP@Example.com", request_id: crypto.randomUUID() }
  });
  assert.equal(r1.status, 202);
  const j1 = await r1.json();
  assert.equal(j1.payment, "creating");
  assert.equal(mpOrders.size, 1, "Order exists in MP despite dropped HTTP response");

  // Backdate expires -> expire() MUST NOT release while MP order state is unknown!
  h.storage.db.prepare("UPDATE appointments SET expires=? WHERE id=?").run(Date.now() - 60000, j1.reference);
  assert.equal(h.doObj.expire(), 0, "expire() must never release uncertain creating order");
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(j1.reference).status, "pending");

  // Network error during cancelMP -> 503, slot remains held
  mpForceNetworkError = true;
  const cFail = await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: j1.lookup } });
  assert.equal(cFail.status, 503);
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(j1.reference).status, "pending");

  // Network restored -> cancelMP searches external_reference, cancels order, verifies canceled, then releases
  mpForceNetworkError = false;
  const cOk = await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: j1.lookup } });
  assert.equal(cOk.status, 200);
  const cancelled = await cOk.json();
  assert.equal(cancelled.payment, "cancelled");
  assert.equal(cancelled.booking, "cancelled");
  assert.ok(mpCalls.some((c) => c.method === "GET" && c.path === "/v1/orders" && c.search.includes("external_reference=santino_" + j1.reference)));
  assert.ok(mpCalls.some((c) => c.method === "POST" && /^\/v1\/orders\/[^/]+\/cancel$/.test(c.path)));
  const row = h.storage.db.prepare("SELECT order_id, payer_email, state FROM mp_orders WHERE appointment=?").get(j1.reference);
  assert.ok(row.order_id);
  assert.equal(row.payer_email, "");
  assert.equal(row.state, "cancelled");
  const slots = await (await h.call("client", `/api/slots?barber=${barberId}&service=corte&day=${day}`)).json();
  assert.ok(slots.slots.includes(660));
});

// 5. Review Finding #2B: idempotent seal, alarm expiration verification, and late payment conflict -> review=1
await test("Finding 2B: Idempotent seal on empty search, alarm() cancels expired checkout, late conflict flags review", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  // Case 1: POST failed without creating order -> after >20s, cancelMP seals idempotency key, cancels, confirms
  mpForceNetworkError = true;
  const r1 = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 600, customer: "Seal Case", phone: "3415550104", email: "seal@example.com", request_id: crypto.randomUUID() }
  });
  assert.equal(r1.status, 202);
  const j1 = await r1.json();
  mpForceNetworkError = false;
  h.storage.db.prepare("UPDATE mp_orders SET created=? WHERE appointment=?").run(Date.now() - 30000, j1.reference);
  const c1 = await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: j1.lookup } });
  assert.equal(c1.status, 200);
  const c1j = await c1.json();
  assert.equal(c1j.payment, "cancelled");
  assert.equal(c1j.booking, "cancelled");
  const sealedPost = mpCalls.find((c) => c.method === "POST" && c.path === "/v1/orders" && c.headers["X-Idempotency-Key"] === j1.reference);
  assert.ok(sealedPost, "Must seal creation using original appointment idempotency key");

  // Case 2: Checkout order past local deadline -> expire() holds, alarm() cancels & verifies before expiring
  const s2 = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 720, customer: "Exp Case", phone: "3415550105", email: "exp@example.com", request_id: crypto.randomUUID() }
  })).json();
  const oid2 = h.storage.db.prepare("SELECT order_id FROM mp_orders WHERE appointment=?").get(s2.reference).order_id;
  h.storage.db.prepare("UPDATE appointments SET expires=? WHERE id=?").run(Date.now() - 5000, s2.reference);
  assert.equal(h.doObj.expire(), 0, "expire() must hold unverified checkout order");
  mpForceNetworkError = true;
  await h.doObj.alarm();
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s2.reference).status, "pending");
  const alarmAfterFail = await h.storage.getAlarm();
  assert.ok(alarmAfterFail >= Date.now() + 25000, "Alarm must respect backoff after failed expired verification");
  const callsBeforeImmediate = mpCalls.length;
  mpForceNetworkError = false;
  await h.doObj.alarm();
  assert.equal(mpCalls.length, callsBeforeImmediate, "Immediate alarm before next_check must not query MP again");
  h.storage.db.prepare("UPDATE mp_orders SET next_check=? WHERE appointment=?").run(Date.now() - 1000, s2.reference);
  await h.doObj.alarm();
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s2.reference).status, "expired");
  assert.equal(mpOrders.get(oid2).status, "canceled");

  // Case 3: Slot taken by another client -> late accreditation on expired order flags review=1, NO overlap, NO email
  const s3 = await h.call("client", "/api/request", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 720, customer: "New Client", phone: "3415550106", email: "new@example.com", request_id: crypto.randomUUID() }
  });
  assert.equal(s3.status, 201);
  const local=await s3.json();assert.equal(local.status,"booked");
  assert.equal(brevoDelivered.length,1,"the legitimate new cash booking gets its own confirmation");
  mpOrders.get(oid2).status = "processed";
  mpOrders.get(oid2).status_detail = "accredited";
  mpOrders.get(oid2).total_paid_amount = "20000.00";
  mpOrders.get(oid2).last_updated_date = new Date(Date.now() + 2000).toISOString();
  await h.sendMPWebhook(oid2);

  const mp2 = h.storage.db.prepare("SELECT state, review, provider_detail FROM mp_orders WHERE appointment=?").get(s2.reference);
  assert.equal(mp2.state, "review");
  assert.equal(mp2.review, 1);
  assert.equal(mp2.provider_detail, "pago_tardio_horario_ocupado");
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s2.reference).status, "expired");
  assert.equal(brevoDelivered.length,1,"no additional email for expired late-paid order");
  assert.equal(brevoDelivered[0].email,"new@example.com");
  const dash = await (await h.call("owner", `/api/dashboard?from=${day}&to=${day}`, { cookie })).json();
  assert.ok(dash.mpAlerts.some((a) => a.id === s2.reference && a.state === "review"));
});

// 6. Review Finding #2C: dropped creation where buyer actually paid before cancelMP()
await test("Finding 2C: cancelMP recovers already-paid order whose creation response was dropped", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  mpDropCreateResponseAfterAccept = true;
  const r1 = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 840, customer: "Paid Drop", phone: "3415550107", email: "pd@example.com", request_id: crypto.randomUUID() }
  });
  const j1 = await r1.json();
  const order = [...mpOrders.values()][0];
  order.status = "processed";
  order.status_detail = "accredited";
  order.total_paid_amount = "20000.00";
  order.last_updated_date = new Date(Date.now() + 1000).toISOString();

  const c = await (await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: j1.lookup } })).json();
  assert.equal(c.payment, "paid");
  assert.equal(c.booking, "booked");
  assert.equal(brevoDelivered.length, 1);
});

// 7. Review Finding #3: Brevo lost response -> reconcile, duplicate_parameter inside window, halt outside window
await test("Finding 3A: Lost Brevo response reconciles via /v3/smtp/emails with only 1 POST", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const s = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "Ambig A", phone: "3415550108", email: "amba@example.com", request_id: crypto.randomUUID() }
  })).json();
  const oid = [...mpOrders.keys()][0];
  mpOrders.get(oid).status = "processed";
  mpOrders.get(oid).status_detail = "accredited";
  mpOrders.get(oid).total_paid_amount = "20000.00";
  mpOrders.get(oid).last_updated_date = new Date(Date.now() + 1000).toISOString();

  brevoAcceptThenDrop = true;
  await h.sendMPWebhook(oid);

  const m1 = h.storage.db.prepare("SELECT state, idempotency_key, ambiguous_since FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(m1.state, "ambiguous");
  assert.ok(m1.idempotency_key);
  assert.ok(m1.ambiguous_since > 0);
  assert.equal(brevoPostCalls.length, 1);

  h.storage.db.prepare("UPDATE booking_emails SET next_retry=? WHERE appointment=?").run(Date.now() - 1000, s.reference);
  await h.doObj.alarm();
  await h.ctx.flush();

  const m2 = h.storage.db.prepare("SELECT state, message_id FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(m2.state, "sent");
  assert.ok(m2.message_id);
  assert.equal(brevoPostCalls.length, 1, "Must not send a second POST when reconciliation finds the email");
  assert.equal(brevoDelivered.length, 1);
  assert.ok(brevoSearchCalls >= 1);
});

await test("Finding 3B: Lost Brevo response inside 25m window reuses same idempotencyKey and handles duplicate_parameter", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const s = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 720, customer: "Ambig B", phone: "3415550109", email: "ambb@example.com", request_id: crypto.randomUUID() }
  })).json();
  const oid = [...mpOrders.keys()][0];
  mpOrders.get(oid).status = "processed";
  mpOrders.get(oid).status_detail = "accredited";
  mpOrders.get(oid).total_paid_amount = "20000.00";
  mpOrders.get(oid).last_updated_date = new Date(Date.now() + 1000).toISOString();

  brevoAcceptThenDrop = true;
  brevoHideFromLogs = true;
  await h.sendMPWebhook(oid);
  assert.equal(brevoPostCalls.length, 1);
  const key1 = brevoPostCalls[0].headers.idempotencyKey;

  h.storage.db.prepare("UPDATE booking_emails SET next_retry=? WHERE appointment=?").run(Date.now() - 1000, s.reference);
  await h.doObj.alarm();
  await h.ctx.flush();

  assert.equal(brevoPostCalls.length, 2);
  assert.equal(brevoPostCalls[1].headers.idempotencyKey, key1, "Retry inside window must reuse exact same idempotencyKey");
  assert.equal(brevoDelivered.length, 1, "Brevo duplicate_parameter must prevent second email");
  const m2 = h.storage.db.prepare("SELECT state FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(m2.state, "sent");
});

await test("Finding 3C: Lost Brevo response outside 25m window NEVER resends POST and halts safely", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const s = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 780, customer: "Ambig C", phone: "3415550110", email: "ambc@example.com", request_id: crypto.randomUUID() }
  })).json();
  const oid = [...mpOrders.keys()][0];
  mpOrders.get(oid).status = "processed";
  mpOrders.get(oid).status_detail = "accredited";
  mpOrders.get(oid).total_paid_amount = "20000.00";
  mpOrders.get(oid).last_updated_date = new Date(Date.now() + 1000).toISOString();

  brevoAcceptThenDrop = true;
  brevoHideFromLogs = true;
  await h.sendMPWebhook(oid);
  assert.equal(brevoPostCalls.length, 1);

  // Move idem_started_at outside the 25-min safe deduplication window
  const oldTs = Date.now() - (BREVO_IDEMPOTENCY_WINDOW_MS + 60000);
  h.storage.db.prepare("UPDATE booking_emails SET idem_started_at=?, ambiguous_since=?, next_retry=? WHERE appointment=?").run(oldTs, oldTs, Date.now() - 1000, s.reference);

  await h.doObj.alarm();
  await h.ctx.flush();
  assert.equal(brevoPostCalls.length, 1, "Must NEVER send a second POST outside deduplication window");
  const mMid = h.storage.db.prepare("SELECT state, next_retry FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(mMid.state, "ambiguous");
  assert.ok(mMid.next_retry > 0);

  // Advance past 2h read-only reconciliation cap -> halts cleanly
  const veryOldTs = Date.now() - 3 * 3600000;
  h.storage.db.prepare("UPDATE booking_emails SET idem_started_at=?, ambiguous_since=?, next_retry=? WHERE appointment=?").run(veryOldTs, veryOldTs, Date.now() - 1000, s.reference);
  await h.doObj.alarm();
  await h.ctx.flush();
  assert.equal(brevoPostCalls.length, 1, "Still must NEVER resend POST after halting");
  const mEnd = h.storage.db.prepare("SELECT state, next_retry FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(mEnd.state, "ambiguous_halted");
  assert.equal(mEnd.next_retry, 0);
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s.reference).status, "booked");
  const st = await (await h.call("client", "/api/mp/status", { method: "POST", body: { lookup: s.lookup } })).json();
  assert.equal(st.email_sent, false);
});

// 8. Regressions: rejected attempt + failed order, cancel denied when processing, concurrency, 503 retry, local booking
await test("Regression: rejected attempt keeps order open; failed order frees slot and sends no email", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const started = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 900, customer: "Rechazo", phone: "3415550111", email: "rechazo@example.com", request_id: crypto.randomUUID() }
  })).json();
  const order = [...mpOrders.values()][0];
  order.transactions.payments.push({ status: "rejected", status_detail: "insufficient_amount" });
  order.last_updated_date = new Date(Date.now() + 500).toISOString();
  const st1 = await (await h.call("client", "/api/mp/status", { method: "POST", body: { lookup: started.lookup } })).json();
  assert.equal(st1.payment, "checkout");
  assert.equal(st1.attempt_rejected, true);
  assert.equal(st1.detail, "attempt_insufficient_amount");

  order.status = "failed";
  order.status_detail = "rejected_by_issuer";
  order.last_updated_date = new Date(Date.now() + 2500).toISOString();
  h.storage.db.prepare("UPDATE mp_orders SET last_checked=0 WHERE appointment=?").run(started.reference);
  const st2 = await (await h.call("client", "/api/mp/status", { method: "POST", body: { lookup: started.lookup } })).json();
  assert.equal(st2.payment, "failed");
  assert.equal(st2.booking, "cancelled");
  assert.equal(brevoDelivered.length, 0);
});

await test("Regression: processing order denies cancel and stays protected from premature expire()", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const started = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 960, customer: "Proc", phone: "3415550112", email: "proc@example.com", request_id: crypto.randomUUID() }
  })).json();
  const orderId = [...mpOrders.keys()][0];
  mpOrders.get(orderId).status = "processing";
  mpOrders.get(orderId).status_detail = "in_process";

  const denied = await (await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: started.lookup } })).json();
  assert.equal(denied.cancel_denied, true);
  assert.equal(denied.payment, "processing");
  assert.equal(denied.booking, "pending");

  h.storage.db.prepare("UPDATE appointments SET expires=? WHERE id=?").run(Date.now() - 60000, started.reference);
  assert.equal(h.doObj.expire(), 0);
});

await test("Regression: concurrent bookings prevent overlap; request_id is idempotent", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const [r1, r2] = await Promise.all([
    h.call("client", "/api/mp/start", { method: "POST", ip: "198.51.100.10", body: { barber: barberId, service: "corte", day, start: 1020, customer: "Uno", phone: "3415550113", email: "u1@example.com", request_id: crypto.randomUUID() } }),
    h.call("client", "/api/mp/start", { method: "POST", ip: "198.51.100.11", body: { barber: barberId, service: "corte", day, start: 1020, customer: "Dos", phone: "3415550114", email: "u2@example.com", request_id: crypto.randomUUID() } })
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
  assert.equal(mpOrders.size, 1);

  const idem = crypto.randomUUID();
  const d1 = await (await h.call("client", "/api/mp/start", { method: "POST", ip: "198.51.100.12", body: { barber: barberId, service: "corte", day, start: 660, customer: "Idem", phone: "3415550115", email: "idem@example.com", request_id: idem } })).json();
  const d2 = await (await h.call("client", "/api/mp/start", { method: "POST", ip: "198.51.100.12", body: { barber: barberId, service: "corte", day, start: 660, customer: "Idem", phone: "3415550115", email: "idem@example.com", request_id: idem } })).json();
  assert.equal(d1.reference, d2.reference);
  assert.equal(mpOrders.size, 2);
});

await test("Regression: closed tab reconciles via alarm(); Brevo 503 is ambiguous and retries safely with same key inside window", async () => {
  brevoStatus = 503;
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const s = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "combo", day, start: 660, customer: "Retry", phone: "3415550116", email: "retry@example.com", request_id: crypto.randomUUID() }
  })).json();
  const oid = [...mpOrders.keys()][0];
  mpOrders.get(oid).status = "processed";
  mpOrders.get(oid).status_detail = "accredited";
  mpOrders.get(oid).total_paid_amount = "28000.00";
  mpOrders.get(oid).last_updated_date = new Date(Date.now() + 1000).toISOString();

  h.storage.db.prepare("UPDATE mp_orders SET next_check=? WHERE appointment=?").run(Date.now() - 1000, s.reference);
  await h.doObj.alarm();
  await h.ctx.flush();

  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s.reference).status, "booked");
  const mailRow1 = h.storage.db.prepare("SELECT state, idempotency_key FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(mailRow1.state, "ambiguous");
  assert.ok(mailRow1.idempotency_key);
  assert.equal(brevoDelivered.length, 0);

  brevoStatus = 201;
  h.storage.db.prepare("UPDATE booking_emails SET next_retry=? WHERE appointment=?").run(Date.now() - 1000, s.reference);
  await h.doObj.alarm();
  await h.ctx.flush();
  assert.equal(h.storage.db.prepare("SELECT state FROM booking_emails WHERE appointment=?").get(s.reference).state, "sent");
  assert.equal(brevoPostCalls.length, 2);
  assert.equal(brevoPostCalls[1].headers.idempotencyKey, mailRow1.idempotency_key);
  assert.equal(brevoDelivered.length, 1);
});

await test("Regression: legacy local pending expires normally, sends email only on manual confirm, serves /api/booking", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const expReq = await (await h.call("client", "/api/request", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 600, customer: "Local Exp", phone: "3415550117", email:"local-exp@example.invalid", request_id: crypto.randomUUID() }
  })).json();
  h.storage.db.prepare("UPDATE appointments SET status='pending',expires=? WHERE id=?").run(Date.now() - 1000, expReq.reference);
  assert.equal(h.doObj.expire(), 1, "Local pending request without MP order must expire normally");

  const req = await (await h.call("client", "/api/request", {
    method: "POST",
    body: { barber: barberId, service: "taper", day, start: 660, customer: "Local Ok", phone: "3415550118", email:"local-ok@example.invalid", request_id: crypto.randomUUID() }
  })).json();
  brevoDelivered.length=0;brevoPostCalls.length=0;brevoIdemMap.clear();
  h.storage.db.prepare("UPDATE appointments SET status='pending',expires=? WHERE id=?").run(Date.now()+600000,req.reference);
  h.storage.db.prepare("UPDATE booking_emails SET recipient=?,state='idle',next_retry=0,queued_at=0 WHERE appointment=?").run("lo@example.com",req.reference);
  await h.doObj.alarm();await h.ctx.flush();
  assert.equal(brevoDelivered.length, 0);

  const confirmRes = await h.call("owner", "/api/appointment", {
    method: "POST",
    cookie,
    body: { id: req.reference, version: 1, action: "state", status: "booked" }
  });
  assert.equal(confirmRes.status, 200);
  assert.equal(brevoDelivered.length, 1);
  assert(brevoPostCalls[0].htmlContent.includes("Pago en el local"));assert(brevoPostCalls[0].textContent.includes("Pago en el local"));
  assert(brevoPostCalls[0].textContent.includes("Importe pendiente: $ 20.000"));

  const view = await (await h.call("client", "/api/booking", { method: "POST", body: { lookup: req.lookup } })).json();
  assert.equal(view.payment, "local_confirmed");
  assert.equal(view.email_sent, true);
  assert.equal((await h.call("client", `/api/calendar.ics?turno=${req.lookup}`)).status, 200);
});

await test("Regression: in-flight creating order (<20s) blocks immediate cancel and recovers with same request_id", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);
  const idemId = crypto.randomUUID();

  mpForceNetworkError = true;
  const r1 = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "InFlight", phone: "3415550119", email: "if@example.com", request_id: idemId }
  });
  assert.equal(r1.status, 202);
  const j1 = await r1.json();
  assert.equal(j1.payment, "creating");

  mpForceNetworkError = false;
  const c1 = await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: j1.lookup } });
  assert.equal(c1.status, 409, "Recent creating order must return 409 to avoid racing initial POST");

  const r2 = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "InFlight", phone: "3415550119", email: "if@example.com", request_id: idemId }
  });
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).reference, j1.reference);
  assert.equal(mpOrders.size, 1);
});

// New Independent Review Test 1: accepted MP creation + dropped response + empty search + 401/403 retry
await test("Review Extra 1: Accepted creation with dropped response, empty search, and 401/403 retry keeps slot protected until confirmed canceled", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);
  const reqId = crypto.randomUUID();

  mpDropCreateResponseAfterAccept = true;
  const r1 = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "Auth Retry", phone: "3415550120", email: "authretry@example.com", request_id: reqId }
  });
  assert.equal(r1.status, 202);
  const j1 = await r1.json();
  assert.equal(mpOrders.size, 1, "Order was accepted by MP before connection dropped");

  // Search temporarily returns 0 orders and retry POST returns 401 (then 403)
  mpSearchReturnEmpty = true;
  mpRetryPostStatus = 401;
  h.storage.db.prepare("UPDATE mp_orders SET created=? WHERE appointment=?").run(Date.now() - 30000, j1.reference);

  const c401 = await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: j1.lookup } });
  assert.equal(c401.status, 503, "401 after ambiguous creation must NOT release slot");
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(j1.reference).status, "pending");

  // Retry startMP with same request_id while 403 occurs -> still 202 & protected
  mpRetryPostStatus = 403;
  const rRetry = await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "Auth Retry", phone: "3415550120", email: "authretry@example.com", request_id: reqId }
  });
  assert.equal(rRetry.status, 202, "403 on retry after ambiguous creation must NOT cancel appointment");
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(j1.reference).status, "pending");

  // Past deadline alarm() while search is empty and retry returns 401 -> still pending & slot unavailable
  mpRetryPostStatus = 401;
  h.storage.db.prepare("UPDATE appointments SET expires=? WHERE id=?").run(Date.now() - 5000, j1.reference);
  h.storage.db.prepare("UPDATE mp_orders SET next_check=? WHERE appointment=?").run(Date.now() - 1000, j1.reference);
  await h.doObj.alarm();
  assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(j1.reference).status, "pending");
  const slotsHeld = await (await h.call("client", `/api/slots?barber=${barberId}&service=corte&day=${day}`)).json();
  assert.ok(!slotsHeld.slots.includes(660), "Slot must stay blocked while order existence is uncertain");

  // Provider recovers -> reconciles existing order, cancels, confirms canceled, then releases slot
  mpSearchReturnEmpty = false;
  mpRetryPostStatus = 0;
  const cRecovered = await h.call("client", "/api/mp/cancel", { method: "POST", body: { lookup: j1.lookup } });
  assert.equal(cRecovered.status, 200);
  const recJson = await cRecovered.json();
  assert.equal(recJson.payment, "cancelled");
  assert.equal(recJson.booking, "cancelled");
  assert.equal(mpOrders.size, 1, "Must never create a second order");
  const slotsFree = await (await h.call("client", `/api/slots?barber=${barberId}&service=corte&day=${day}`)).json();
  assert.ok(slotsFree.slots.includes(660), "Slot is released only after verified cancel");
});

// New Independent Review Test 2: Brevo accepts email then returns 503, retry after 31 minutes
await test("Review Extra 2: Brevo accepts email then returns 503; after 31m never sends a second POST or new key and reconciles cleanly", async () => {
  const h = createHarness();
  const cookie = await h.ownerCookie();
  const barberId = await h.seedBarber(cookie);
  const day = h.nextOpenDay(3);

  const s = await (await h.call("client", "/api/mp/start", {
    method: "POST",
    body: { barber: barberId, service: "corte", day, start: 660, customer: "Brevo 503", phone: "3415550121", email: "b503@example.com", request_id: crypto.randomUUID() }
  })).json();
  const oid = [...mpOrders.keys()][0];
  mpOrders.get(oid).status = "processed";
  mpOrders.get(oid).status_detail = "accredited";
  mpOrders.get(oid).total_paid_amount = "20000.00";
  mpOrders.get(oid).last_updated_date = new Date(Date.now() + 1000).toISOString();

  brevoAcceptThen503 = true;
  brevoHideFromLogs = true;
  await h.sendMPWebhook(oid);

  assert.equal(brevoPostCalls.length, 1);
  assert.equal(brevoDelivered.length, 1);
  const m1 = h.storage.db.prepare("SELECT state, idempotency_key, ambiguous_since FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(m1.state, "ambiguous", "503 must be treated as ambiguous, never definite failure");
  assert.ok(m1.idempotency_key);
  assert.ok(m1.ambiguous_since > 0);
  const originalKey = m1.idempotency_key;

  // Advance 31 minutes (past Brevo's 30m idempotency TTL) with logs still hidden
  const t31 = Date.now() - 31 * 60000;
  h.storage.db.prepare("UPDATE booking_emails SET idem_started_at=?, ambiguous_since=?, next_retry=? WHERE appointment=?").run(t31, t31, Date.now() - 1000, s.reference);
  await h.doObj.alarm();
  await h.ctx.flush();

  assert.equal(brevoPostCalls.length, 1, "Must NEVER send a second POST after 31 minutes");
  assert.equal(brevoDelivered.length, 1, "Must NEVER deliver a duplicate email");
  const mMid = h.storage.db.prepare("SELECT state, idempotency_key FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(mMid.state, "ambiguous");
  assert.equal(mMid.idempotency_key, originalKey, "Must NEVER rotate idempotency key after ambiguous 503");

  // Logs become visible -> read-only reconciliation confirms sent without another POST
  brevoHideFromLogs = false;
  h.storage.db.prepare("UPDATE booking_emails SET next_retry=? WHERE appointment=?").run(Date.now() - 1000, s.reference);
  await h.doObj.alarm();
  await h.ctx.flush();
  assert.equal(brevoPostCalls.length, 1);
  assert.equal(brevoDelivered.length, 1);
  const mDone = h.storage.db.prepare("SELECT state FROM booking_emails WHERE appointment=?").get(s.reference);
  assert.equal(mDone.state, "sent");
});

// New Independent Review Test 3: Alarms respect next_check on processing+expired, handle unavailable config, and stop on manual review
await test("Review Extra 3: Alarms respect next_check for processing+expired, back off on unavailable config, and stop on review", async () => {
  // Part A: processing order with expired appointment keeps next_check backoff (~45s, never 1s) and halts at review (>60m)
  {
    const h = createHarness();
    const cookie = await h.ownerCookie();
    const barberId = await h.seedBarber(cookie);
    const day = h.nextOpenDay(3);

    const s = await (await h.call("client", "/api/mp/start", {
      method: "POST",
      body: { barber: barberId, service: "corte", day, start: 660, customer: "Proc Alarm", phone: "3415550122", email: "pa@example.com", request_id: crypto.randomUUID() }
    })).json();
    const oid = [...mpOrders.keys()][0];
    mpOrders.get(oid).status = "processing";
    mpOrders.get(oid).status_detail = "in_process";
    await h.sendMPWebhook(oid);

    // Expire appointment deadline while next_check is +45s in the future
    const futureCheck = Date.now() + 45000;
    h.storage.db.prepare("UPDATE appointments SET expires=? WHERE id=?").run(Date.now() - 5000, s.reference);
    h.storage.db.prepare("UPDATE mp_orders SET next_check=? WHERE appointment=?").run(futureCheck, s.reference);

    await h.doObj.scheduleMP();
    const scheduled1 = await h.storage.getAlarm();
    assert.ok(scheduled1 >= Date.now() + 40000, `Expected alarm >= +40s, got delta ${scheduled1 - Date.now()}ms`);

    const callsBefore = mpCalls.length;
    await h.doObj.alarm();
    assert.equal(mpCalls.length, callsBefore, "Immediate alarm on processing order before next_check must not query MP");
    const scheduled2 = await h.storage.getAlarm();
    assert.ok(scheduled2 >= Date.now() + 40000, "Alarm must remain ~45s in future, never 1s loop");

    // Simulate >60m in processing -> transitions to review=1, next_check=0, deletes alarm, keeps slot protected
    h.storage.db.prepare("UPDATE mp_orders SET created=?, next_check=? WHERE appointment=?").run(Date.now() - 65 * 60000, Date.now() - 1000, s.reference);
    await h.doObj.alarm();
    const rowEnd = h.storage.db.prepare("SELECT review, next_check, state FROM mp_orders WHERE appointment=?").get(s.reference);
    assert.equal(rowEnd.review, 1);
    assert.equal(rowEnd.next_check, 0);
    assert.equal(rowEnd.state, "processing");
    assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s.reference).status, "pending");
    assert.equal(await h.storage.getAlarm(), null, "Automatic alarms must stop once order requires manual review");
  }

  // Part B: temporarily unavailable MP config backs off (60s, never 1s), recovers when restored, and halts at review after 60m
  {
    const h = createHarness();
    const cookie = await h.ownerCookie();
    const barberId = await h.seedBarber(cookie);
    const day = h.nextOpenDay(3);

    const s1 = await (await h.call("client", "/api/mp/start", {
      method: "POST",
      body: { barber: barberId, service: "corte", day, start: 720, customer: "Cfg Recover", phone: "3415550123", email: "cr@example.com", request_id: crypto.randomUUID() }
    })).json();
    const s2 = await (await h.call("client", "/api/mp/start", {
      method: "POST",
      body: { barber: barberId, service: "corte", day, start: 780, customer: "Cfg Halt", phone: "3415550124", email: "ch@example.com", request_id: crypto.randomUUID() }
    })).json();

    h.storage.db.prepare("UPDATE appointments SET expires=? WHERE id IN (?,?)").run(Date.now() - 5000, s1.reference, s2.reference);
    h.storage.db.prepare("UPDATE mp_orders SET created=? WHERE appointment=?").run(Date.now() - 65 * 60000, s2.reference);

    const savedToken = h.env.MP_ACCESS_TOKEN;
    h.env.MP_ACCESS_TOKEN = "";
    await h.doObj.alarm();

    const r1 = h.storage.db.prepare("SELECT review, next_check, exp_handled, provider_detail FROM mp_orders WHERE appointment=?").get(s1.reference);
    assert.equal(r1.review, 0, "Recent order with temporarily unavailable config should back off, not permanently stop");
    assert.equal(r1.exp_handled, 1);
    assert.equal(r1.provider_detail, "configuracion_no_disponible");
    assert.ok(r1.next_check >= Date.now() + 55000, "Unavailable config must back off >= 55s");
    assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s1.reference).status, "pending");

    const r2 = h.storage.db.prepare("SELECT review, next_check, provider_detail FROM mp_orders WHERE appointment=?").get(s2.reference);
    assert.equal(r2.review, 1, "Order >60m with unavailable config must enter manual review");
    assert.equal(r2.next_check, 0);
    assert.equal(r2.provider_detail, "configuracion_no_disponible");
    assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s2.reference).status, "pending");

    const alarmAt = await h.storage.getAlarm();
    assert.ok(alarmAt >= Date.now() + 55000, "Alarm must follow s1 backoff, never 1s");

    // Restore config and advance s1 next_check -> s1 cancels/verifies and expires cleanly; s2 stays halted in review
    h.env.MP_ACCESS_TOKEN = savedToken;
    h.storage.db.prepare("UPDATE mp_orders SET next_check=? WHERE appointment=?").run(Date.now() - 1000, s1.reference);
    await h.doObj.alarm();
    assert.equal(h.storage.db.prepare("SELECT status FROM appointments WHERE id=?").get(s1.reference).status, "expired");
    assert.equal(h.storage.db.prepare("SELECT state, review FROM mp_orders WHERE appointment=?").get(s1.reference).review, 0);
    assert.equal(h.storage.db.prepare("SELECT review, next_check FROM mp_orders WHERE appointment=?").get(s2.reference).review, 1);
    assert.equal(await h.storage.getAlarm(), null, "Once s1 expired and s2 is in review, no alarm should remain");
  }
});


await test("Concurrency: repeated same checkout during provider delay issues one POST and one held booking",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const body={barber,service:"corte",day,start:600,customer:"Fixture",phone:"3410000000",email:"test@example.com",request_id:crypto.randomUUID()};
 const gate=latch();mpPostGate=gate.promise;
 const first=h.call("client","/api/mp/start",{method:"POST",body,ip:"198.51.100.21"});
 try{
   await until(()=>mpCalls.filter(x=>x.method==="POST"&&x.path==="/v1/orders").length===1);
   const duplicate=await h.call("client","/api/mp/start",{method:"POST",body,ip:"198.51.100.22"});
   assert.equal(duplicate.status,202);
   assert.equal((await duplicate.json()).payment,"creating");
   assert.equal(mpCalls.filter(x=>x.method==="POST"&&x.path==="/v1/orders").length,1);
   assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM appointments").get().n,1);
   const m=h.storage.db.prepare("SELECT last_checked,next_check,provider_detail FROM mp_orders").get();
   assert.equal(m.provider_detail,"creacion_en_curso");assert(m.last_checked>0&&m.next_check>0);
   assert(await h.storage.getAlarm());
 }finally{gate.release();mpPostGate=null}
 assert.equal((await first).status,201);assert.equal(mpOrders.size,1);
});
await test("Concurrency: MP overload returns retryable 503 before reservation; retry same request succeeds",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const orders=Array.from({length:9},(_,i)=>({barber,service:"corte",day,start:600+60*i,customer:"Fixture",phone:"34100000"+String(i).padStart(2,"0"),email:`test${i}@example.com`,request_id:crypto.randomUUID()}));
 const call=(body,i)=>h.call("client","/api/mp/start",{method:"POST",body,ip:"198.51.100."+(i+30)});
 const gate=latch();mpPostGate=gate.promise;
 const pending=orders.slice(0,8).map(call);
 try{
   await until(()=>mpCalls.filter(x=>x.method==="POST"&&x.path==="/v1/orders").length===8);
   const excess=await call(orders[8],8);assert.equal(excess.status,503);assert.equal(excess.headers.get("Retry-After"),"2");
   assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM appointments").get().n,8);
 }finally{gate.release();mpPostGate=null}
 assert((await Promise.all(pending)).every(r=>r.status===201));
 assert.equal((await call(orders[8],8)).status,201);assert.equal(mpOrders.size,9);
});
await test("Concurrency: identical payment polling does not launch another slow GET",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const started=await (await h.call("client","/api/mp/start",{method:"POST",body:{barber,service:"corte",day,start:600,customer:"Fixture",phone:"3410000000",email:"test@example.com",request_id:crypto.randomUUID()}})).json();
 const gate=latch();mpGetGate=gate.promise;const checks=()=>mpCalls.filter(x=>x.method==="GET"&&x.path.startsWith("/v1/orders/")).length;
 const first=h.call("client","/api/mp/status",{method:"POST",body:{lookup:started.lookup}});
 try{
   await until(()=>checks()===1);
   h.storage.db.prepare("UPDATE mp_orders SET last_checked=0 WHERE appointment=?").run(started.reference);
   const second=await h.call("client","/api/booking",{method:"POST",body:{lookup:started.lookup}});
   assert.equal(second.status,200);assert.equal(checks(),1);
 }finally{gate.release();mpGetGate=null}
 assert.equal((await first).status,200);assert.equal(checks(),1);
});
await test("Concurrency: 100 simultaneous local requests to two available barbers retain only 2 non-overlapping slots",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie();await h.seedBarber(cookie,"Uno");await h.seedBarber(cookie,"Dos");
 const day=h.nextOpenDay(3),started=Date.now();
 const all=await Promise.all(Array.from({length:100},(_,i)=>h.call("client","/api/request",{method:"POST",ip:"198.51.100."+(i+1),body:{barber:"any",service:"corte",day,start:600,customer:"Fixture",phone:"3410000000",email:"load@example.invalid",request_id:crypto.randomUUID()}})));
 assert.equal(all.filter(r=>r.status===201).length,2);assert.equal(all.filter(r=>r.status===409).length,98);
 assert.equal(h.storage.db.prepare("SELECT COUNT(DISTINCT barber) n FROM appointments WHERE day=? AND start=600 AND status='booked'").get(day).n,2);
 assert.equal(mpCalls.length,0);console.log("  100 competing local bookings:",Date.now()-started,"ms (SQLite/mock)");
});
await test("Concurrency: 18 independent confirmations return before Brevo, bounded immediate mail queue sends once",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 brevoDelay=100;
 const bodies=Array.from({length:18},(_,i)=>({barber,service:"corte",day:h.nextOpenDay(3+7*Math.floor(i/9)),start:600+60*(i%9),customer:"Fixture",phone:"3410000000",email:`mail${i}@example.com`,request_id:crypto.randomUUID()}));
 // Use the actual worker entry point without the harness flush after each response.
 const start=Date.now();
 const responses=await Promise.all(bodies.map(body=>ownerWorker.fetch(new Request(OWNER_ORIGIN+"/api/book",{method:"POST",headers:{Origin:OWNER_ORIGIN,"Content-Type":"application/json",Cookie:cookie,"cf-connecting-ip":"203.0.113.42"},body:JSON.stringify(body)}),h.env)));
 const bookedMs=Date.now()-start;assert(responses.every(r=>r.status===201));assert(brevoDelivered.length===0,"booking responses must not wait for delayed email provider");
 // Public agenda remains responsive during active email network requests.
 const pub=await ownerWorker.fetch(new Request(OWNER_ORIGIN+"/api/public"),h.env);assert.equal(pub.status,200);
 await h.ctx.flush();const sentMs=Date.now()-start;
 if(brevoDelivered.length<18){await h.doObj.alarm();await h.ctx.flush()}
 assert.equal(brevoDelivered.length,18);assert.equal(new Set(brevoDelivered.map(x=>x.email)).size,18);
 assert.equal(brevoPostCalls.length,18);assert(brevoMaxActive<=3&&brevoMaxActive>=2);
 assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM booking_emails WHERE state='sent'").get().n,18);
 assert(Date.now()-start<20000);console.log("  18 confirmations:",bookedMs,"ms response, first drain:",sentMs,"ms; all mail:",Date.now()-start,"ms; max concurrent mock sends:",brevoMaxActive);
});
await test("Concurrency: missing Brevo config backs off whole queue; obsolete rows cannot spin alarms",async()=>{
 const h=createHarness({BREVO_API_KEY:"",BREVO_SENDER_EMAIL:""}),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const r=await h.call("owner","/api/book",{method:"POST",cookie,body:{barber,service:"corte",day,start:600,customer:"Fixture",phone:"3410000000",email:"test@example.com"}});
 assert.equal(r.status,201);const v=await r.json();
 let state=h.storage.db.prepare("SELECT state,next_retry,last_error FROM booking_emails WHERE appointment=?").get(v.reference);
 assert.equal(state.state,"queued");assert.equal(state.last_error,"config_pendiente");assert(state.next_retry>Date.now()+240000);
 h.storage.db.prepare("UPDATE appointments SET status='done' WHERE id=?").run(v.reference);
 h.storage.db.prepare("UPDATE booking_emails SET next_retry=? WHERE appointment=?").run(Date.now()-1,v.reference);
 await h.doObj.alarm();state=h.storage.db.prepare("SELECT state,next_retry FROM booking_emails WHERE appointment=?").get(v.reference);
 assert.equal(state.state,"permanent_error");assert.equal(state.next_retry,0);assert.equal(await h.storage.getAlarm(),null);assert.equal(brevoPostCalls.length,0);
});


await test("Closures: public range, slots (specific/any), and booking for clients/owner/staff block closed dates",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const pub=await (await h.call("client","/api/public")).json();
 assert(Array.isArray(pub.closures));
 const day=pub.closures.find(x=>x.day>pub.today)?.day;
 assert(day,"next 60 days should include a closure");const expected=closureReason(day);
 assert(expected);assert(pub.closures.every(x=>x.day>=pub.today&&x.day<=pub.maxDate&&x.reason===closureReason(x.day)));
 const all=await (await h.call("client","/api/slots?barber=any&service=corte&day="+day)).json();
 assert.deepEqual(all,{slots:[],counts:{},closure:expected});
 const exact=await (await h.call("owner","/api/slots?barber="+barber+"&service=corte&day="+day)).json();
 assert.deepEqual(exact,{slots:[],closure:expected});
 const base={barber,service:"corte",day,start:600,customer:"Fixture",phone:"3410000000",email:"test@example.com"};
 for(const [site,path,session] of [["client","/api/request",undefined],["client","/api/mp/start",undefined],["owner","/api/book",cookie]]){
    const r=await h.call(site,path,{method:"POST",cookie:session,body:{...base,request_id:crypto.randomUUID()}});
    assert.equal(r.status,409);assert.equal((await r.json()).closure,expected);
 }
 const staffCall=(path,body,session)=>serve(new Request("https://barberos.fixture.example"+path,{method:"POST",headers:{Origin:"https://barberos.fixture.example","Content-Type":"application/json","cf-connecting-ip":"192.0.2.40",...(session?{Cookie:session}:{})},body:JSON.stringify(body)}),h.env,"staff","<html>fixture</html>");
 const staffLogin=await staffCall("/api/login",{role:"staff",barber,password:"test-barber-password-2026"});
 assert.equal(staffLogin.status,200);const staffCookie=staffLogin.headers.get("set-cookie").split(";")[0];
 const staffBook=await staffCall("/api/book",{...base,request_id:crypto.randomUUID()},staffCookie);
 assert.equal(staffBook.status,409);assert.equal((await staffBook.json()).closure,expected);
 assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM appointments").get().n,0);
 assert.equal(mpCalls.length,0);assert.equal(brevoPostCalls.length,0);
 const good=h.nextOpenDay(3);
 const allowed=await h.call("client","/api/request",{method:"POST",body:{...base,day:good,request_id:crypto.randomUUID()}});
 assert.equal(allowed.status,201);
});
await test("Closures: existing pending appointment stays in place, idempotent retrieval and confirmation allowed",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const pub=await (await h.call("client","/api/public")).json(),closed=pub.closures.find(x=>x.day>pub.today).day;
 const request={barber,service:"corte",day,start:600,customer:"Fixture",phone:"3410000000",email:"closure@example.invalid",request_id:crypto.randomUUID()};
 const pending=await h.call("client","/api/request",{method:"POST",body:request});assert.equal(pending.status,201);
 const {reference,lookup}=await pending.json();
 // Local synthetic fixture representing a reservation stored before the closure rule.
 h.storage.db.prepare("UPDATE appointments SET day=?,status='pending',expires=? WHERE id=?").run(closed,Date.now()+600000,reference);
 let t=h.storage.db.prepare("SELECT * FROM appointments WHERE id=?").get(reference);assert.equal(t.status,"pending");
 const repeat=await h.call("client","/api/request",{method:"POST",body:{...request,day:closed}});
 assert.equal(repeat.status,200);assert.equal((await repeat.json()).reference,reference);
 const confirmed=await h.call("owner","/api/appointment",{method:"POST",cookie,body:{id:reference,version:t.version,action:"state",status:"booked"}});
 assert.equal(confirmed.status,200);t=h.storage.db.prepare("SELECT * FROM appointments WHERE id=?").get(reference);
 assert.equal(t.status,"booked");assert.equal(t.day,closed);assert.equal(t.start,600);
 const view=await h.call("client","/api/booking",{method:"POST",body:{lookup}});assert.equal(view.status,200);assert.equal((await view.json()).day,closed);
 // Confirmability checks don't collide with their own row.
 assert.equal(h.doObj.canConfirmAppointment({...t,status:"pending"}),true);
 assert.equal(h.doObj.canConfirmAppointment({...t,status:"expired"}),false);
});

await test("Closures: approved payment still confirms an existing pending reservation; expired closed-date late payment goes to review",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const pub=await (await h.call("client","/api/public")).json(),closed=pub.closures.find(x=>x.day>pub.today).day;
 const start=async (minute)=>await (await h.call("client","/api/mp/start",{method:"POST",body:{barber,service:"corte",day,start:minute,customer:"Fixture",phone:"3410000000",email:"paid"+minute+"@example.com",request_id:crypto.randomUUID()}})).json();
 const pending=await start(600),late=await start(660);
 h.storage.db.prepare("UPDATE appointments SET day=? WHERE id=?").run(closed,pending.reference);
 h.storage.db.prepare("UPDATE appointments SET day=?,status='expired',expires=0 WHERE id=?").run(closed,late.reference);
 for(const id of mpOrders.keys()){
   const order=mpOrders.get(id);order.status="processed";order.status_detail="accredited";order.total_paid_amount="20000.00";order.last_updated_date=new Date(Date.now()+1000).toISOString();
   assert.equal((await h.sendMPWebhook(id)).status,200);
 }
 const p=h.storage.db.prepare("SELECT status,day,start,paid FROM appointments WHERE id=?").get(pending.reference);
 assert.equal(p.status,"booked");assert.equal(p.day,closed);assert.equal(p.start,600);assert.equal(p.paid,20000);
 const l=h.storage.db.prepare("SELECT status,day,start FROM appointments WHERE id=?").get(late.reference);
 assert.equal(l.status,"expired");assert.equal(l.day,closed);
 assert.equal(h.storage.db.prepare("SELECT state FROM mp_orders WHERE appointment=?").get(late.reference).state,"review");
 assert.equal(brevoDelivered.length,1);
});

async function googleBook(h,cookie,barber,start=600,email="google-fixture@example.com"){
 const r=await h.call("owner","/api/book",{method:"POST",cookie,body:{barber,service:"corte",day:h.nextOpenDay(3),start,customer:"Fixture",phone:"3410000000",email,request_id:crypto.randomUUID()}});
 assert.equal(r.status,201);return await r.json();
}
function dueMail(h,id){h.storage.db.prepare("UPDATE booking_emails SET next_retry=? WHERE appointment=?").run(Date.now()-1,id)}
function mailRow(h,id){return h.storage.db.prepare("SELECT * FROM booking_emails WHERE appointment=?").get(id)}
await test("Google adapter: selected provider sends through signed redirect, no Brevo, hides URL/secret",async()=>{
 const h=createHarness(googleEnv()),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);googleMode="redirect";
 const pub=await (await h.call("client","/api/public")).json();assert.deepEqual(pub.email,{enabled:true,apiKey:true,senderEmail:true,provider:"google_apps_script"});
 assert(!JSON.stringify(pub).includes(GOOGLE_URL_FIXTURE));assert(!JSON.stringify(pub).includes(GOOGLE_SECRET_FIXTURE));
 const v=await googleBook(h,cookie,barber);const m=mailRow(h,v.reference);
 assert.equal(m.state,"sent");assert.equal(m.provider,"google_apps_script");assert.equal(googlePosts.length,1);assert.equal(googleDelivered.size,1);
 assert.equal(m.message_id,m.idempotency_key);assert.equal(googlePosts[0].id,m.idempotency_key);
 assert.equal(brevoPostCalls.length,0);assert(googlePosts[0].html.includes("Consultar mi turno"));assert(googlePosts[0].text.includes("Consultar mi turno"));
 const status=await (await h.call("client","/api/booking",{method:"POST",body:{lookup:v.lookup}})).json();assert.equal(status.email_sent,true);
});
await test("Google adapter: missing config does not fall back even if Brevo configured",async()=>{
 const h=createHarness(googleEnv({GOOGLE_MAIL_SHARED_SECRET:""})),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const pub=await (await h.call("client","/api/public")).json();assert.equal(pub.email.enabled,false);assert.equal(pub.email.provider,"google_apps_script");
 const v=await googleBook(h,cookie,barber);const m=mailRow(h,v.reference);
 assert.equal(m.state,"queued");assert.equal(m.attempts,0);assert.equal(m.provider,"");assert.equal(m.last_error,"config_pendiente");
 assert.equal(brevoPostCalls.length,0);assert.equal(googlePosts.length,0);
 Object.assign(h.env,googleEnv());dueMail(h,v.reference);await h.doObj.alarm();await h.ctx.flush();
 assert.equal(mailRow(h,v.reference).state,"sent");assert.equal(googlePosts.length,1);
});
await test("Google adapter: lost response keeps same ID; provider switch pauses ambiguous original and never falls back",async()=>{
 const h=createHarness(googleEnv()),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);googleMode="drop";
 const v=await googleBook(h,cookie,barber);const first=mailRow(h,v.reference);
 assert.equal(first.state,"ambiguous");assert.equal(googleDelivered.size,1);assert.equal(googlePosts.length,1);
 h.env.EMAIL_PROVIDER="brevo";dueMail(h,v.reference);await h.doObj.alarm();await h.ctx.flush();
 const pinned=mailRow(h,v.reference);assert.equal(pinned.state,"ambiguous");assert.equal(pinned.provider,"google_apps_script");assert.equal(pinned.idempotency_key,first.idempotency_key);assert.equal(brevoPostCalls.length,0);
 h.env.EMAIL_PROVIDER="google_apps_script";dueMail(h,v.reference);await h.doObj.alarm();await h.ctx.flush();
 assert.equal(mailRow(h,v.reference).state,"sent");assert.equal(googlePosts.length,2);assert.equal(googlePosts[0].id,googlePosts[1].id);assert.equal(googleDelivered.size,1);
});
await test("Google adapter: existing ambiguous Brevo row pauses on Google, resumes only with Brevo",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);brevoAcceptThenDrop=true;
 const v=await googleBook(h,cookie,barber);const b=mailRow(h,v.reference);
 assert.equal(b.state,"ambiguous");assert.equal(b.provider,"brevo");assert.equal(brevoDelivered.length,1);
 Object.assign(h.env,googleEnv());dueMail(h,v.reference);await h.doObj.alarm();await h.ctx.flush();
 assert.equal(mailRow(h,v.reference).provider,"brevo");assert.equal(googlePosts.length,0);assert.equal(brevoPostCalls.length,1);
 h.env.EMAIL_PROVIDER="brevo";dueMail(h,v.reference);await h.doObj.alarm();await h.ctx.flush();assert.equal(mailRow(h,v.reference).state,"sent");assert.equal(brevoDelivered.length,1);
});
await test("Google adapter: old/cancelled/past backlog held, recent unattempted future confirmation sends",async()=>{
 const h=createHarness({BREVO_API_KEY:"",BREVO_SENDER_EMAIL:""}),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const stale=await googleBook(h,cookie,barber,600),cancelled=await googleBook(h,cookie,barber,660),past=await googleBook(h,cookie,barber,720),recent=await googleBook(h,cookie,barber,780);
 h.storage.db.prepare("UPDATE booking_emails SET queued_at=? WHERE appointment=?").run(Date.now()-90000000,stale.reference);
 h.storage.db.prepare("UPDATE appointments SET status='cancelled' WHERE id=?").run(cancelled.reference);
 h.storage.db.prepare("UPDATE appointments SET day='2020-01-01' WHERE id=?").run(past.reference);
 Object.assign(h.env,googleEnv());for(const v of [stale,cancelled,past,recent])dueMail(h,v.reference);
 await h.doObj.alarm();await h.ctx.flush();
 for(const v of [stale,past]){const m=mailRow(h,v.reference);assert.equal(m.state,"queued");assert.equal(m.next_retry,0);assert.equal(m.last_error,"backlog_revisar")}
 assert.equal(mailRow(h,cancelled.reference).state,"permanent_error");assert.equal(mailRow(h,recent.reference).state,"sent");
 assert.equal(googlePosts.length,1);assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM booking_emails").get().n,4);
});
await test("Google adapter: local rolling quota blocks 101st before network; provider quota cools all rows",async()=>{
 const h=createHarness(googleEnv()),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 for(let i=0;i<100;i++)h.storage.db.prepare("INSERT INTO google_mail_usage VALUES(?,?)").run(crypto.randomUUID(),Date.now()-3600000);
 const v=await googleBook(h,cookie,barber,600);assert.equal(googlePosts.length,0);assert.equal(mailRow(h,v.reference).last_error,"google_cuota_local");
 h.storage.db.prepare("UPDATE google_mail_usage SET attempted_at=?").run(Date.now()-90000000);
 dueMail(h,v.reference);googleMode="quota";await h.doObj.alarm();await h.ctx.flush();
 let m=mailRow(h,v.reference);assert.equal(m.state,"queued");assert.equal(m.attempts,0);assert.equal(m.last_error,"google_cuota_agotada");assert(m.next_retry>Date.now()+3500000);
 const b=await googleBook(h,cookie,barber,660);assert.equal(mailRow(h,b.reference).last_error,"google_cuota_agotada");assert.equal(googlePosts.length,1);
 assert.equal(brevoPostCalls.length,0);
});
await test("Google adapter: uncertain final and wrong success message ID never claim delivery",async()=>{
 const h=createHarness(googleEnv()),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 googleMode="uncertain";const halted=await googleBook(h,cookie,barber,600);assert.equal(mailRow(h,halted.reference).state,"ambiguous_halted");
 googleMode="wrong_id";const wrong=await googleBook(h,cookie,barber,660);assert.equal(mailRow(h,wrong.reference).state,"ambiguous");
 assert.equal(googleDelivered.size,0);assert.equal(brevoPostCalls.length,0);
});

await test("Google adapter: 18 distinct recipients concurrently book and get one correct message each; canonical links and calendars work",async()=>{
 const h=createHarness(googleEnv()),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const domains=["example.com","example.net","example.org"];
 const bodies=Array.from({length:18},(_,i)=>({barber,service:"corte",day:h.nextOpenDay(3+7*Math.floor(i/9)),start:600+60*(i%9),customer:"Fixture",phone:"3410000000",email:`fixture${i}@${domains[i%3]}`,request_id:crypto.randomUUID()}));
 const start=Date.now();
 const responses=await Promise.all(bodies.map(body=>ownerWorker.fetch(new Request(OWNER_ORIGIN+"/api/book",{method:"POST",headers:{Origin:OWNER_ORIGIN,"Content-Type":"application/json",Cookie:cookie,"cf-connecting-ip":"203.0.113.42"},body:JSON.stringify(body)}),h.env)));
 assert(responses.every(r=>r.status===201));
 const reservations=await Promise.all(responses.map(r=>r.json()));
 await h.ctx.flush();if(googleDelivered.size<18){await h.doObj.alarm();await h.ctx.flush()}
 assert.equal(googleDelivered.size,18);assert.equal(googlePosts.length,18);
 assert.equal(new Set(googlePosts.map(x=>x.to)).size,18);
 for(let i=0;i<18;i++){
   const v=reservations[i],msg=googlePosts.find(x=>x.to===bodies[i].email);
   assert(msg);assert(msg.html.includes("https://santinos-nueva-clientes.s15472173.workers.dev/?turno="+v.lookup));
   assert(msg.html.includes("https://santinos-nueva-clientes.s15472173.workers.dev/api/calendar.ics?turno="+v.lookup));
   const cal=await h.call("client","/api/calendar.ics?turno="+v.lookup);assert.equal(cal.status,200);
 }
 console.log("  18 independent Google mock emails:",Date.now()-start,"ms (local mocked provider; not internet delivery)");
});

await test("Cash: new client requests confirm immediately, persist unpaid, enqueue exactly one Gmail confirmation",async()=>{
 const h=createHarness(googleEnv()),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const body={barber,service:"corte",day,start:600,customer:"Cash Fixture",phone:"3410000000",email:"cash-fixture@example.com",request_id:crypto.randomUUID()};
 const [first,second]=await Promise.all([h.call("client","/api/request",{method:"POST",body}),h.call("client","/api/request",{method:"POST",body})]);
 assert.deepEqual([first.status,second.status].sort(),[200,201]);const a=await first.json(),b=await second.json();
 assert.equal(a.reference,b.reference);assert.equal(a.status,"booked");assert.equal(a.expires,0);assert.equal(b.status,"booked");assert.equal(a.lookup,b.lookup);
 assert.equal(a.payment,"local_confirmed");assert.equal(a.booking,"booked");assert.equal(a.mode,"local");assert.equal(a.amount,a.price);assert.equal(a.service_id,body.service);assert.equal(a.barber_id,barber);assert.equal(a.has_email,true);
 const saved=h.storage.db.prepare("SELECT status,paid,expires FROM appointments WHERE id=?").get(a.reference);
 assert.equal(saved.status,"booked");assert.equal(saved.paid,0);assert.equal(saved.expires,0);
 assert.equal(mpCalls.length,0);assert.equal(googlePosts.length,1);assert.equal(googleDelivered.size,1);
 assert.equal(googlePosts[0].subject,confirmationSubject(a.code));assert.equal(googlePosts[0].to,body.email);
 assert(googlePosts[0].html.includes("Pago en el local"));assert(googlePosts[0].text.includes("Importe pendiente: $ 20.000"));assert(googlePosts[0].text.includes("no acredita ningún pago"));
 assert.equal(mailRow(h,a.reference).state,"sent");
 const owner=await(await h.call("owner","/api/dashboard?from="+day+"&to="+day,{cookie})).json();
 assert(owner.turns.some(t=>t.id===a.reference&&t.status==="booked"&&t.paid===0));
 const view=await(await h.call("client","/api/booking",{method:"POST",body:{lookup:a.lookup}})).json();
 assert.equal(view.payment,"local_confirmed");assert.equal(view.booking,"booked");assert.equal(view.email_sent,true);assert.equal(view.email_state,"sent");
 assert.equal(h.doObj.expire(),0);
 const conflict=await h.call("client","/api/request",{method:"POST",body:{...body,request_id:crypto.randomUUID()}});
 assert.equal(conflict.status,409);assert.equal(h.storage.db.prepare("SELECT COUNT(*) AS n FROM appointments").get().n,1);
});
await test("Cash: provider unavailable preserves booked unpaid reservation and queued email, no false success",async()=>{
 const h=createHarness(googleEnv({GOOGLE_MAIL_SHARED_SECRET:""})),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const body={barber,service:"corte",day:h.nextOpenDay(3),start:600,customer:"Fixture",phone:"3410000000",email:"cash-fixture@example.com",request_id:crypto.randomUUID()};
 const response=await h.call("client","/api/request",{method:"POST",body});
 assert.equal(response.status,201);const v=await response.json();assert.equal(v.status,"booked");assert.equal(v.expires,0);assert.equal(v.email_sent,false);
 assert.equal(mailRow(h,v.reference).state,"queued");assert.equal(googlePosts.length,0);assert.equal(brevoPostCalls.length,0);
 const owner=h.storage.db.prepare("SELECT status,paid FROM appointments WHERE id=?").get(v.reference);
 assert.equal(owner.status,"booked");assert.equal(owner.paid,0);
});

console.log(`\nALL ${results.length} BACKEND TESTS PASSED!`);

await test("Owner: recent local reservations remain visible outside current date filter",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(9);
 const today=(await (await h.call("client","/api/public")).json()).today;
 const r=await h.call("client","/api/request",{method:"POST",body:{barber,service:"corte",day,start:600,customer:"Fixture",phone:"3410000000",email:"test@example.com",request_id:crypto.randomUUID()}});
 assert.equal(r.status,201);const v=await r.json();
 const filtered=await (await h.call("owner","/api/dashboard?from="+today+"&to="+today,{cookie})).json();
 assert.equal(filtered.turns.some(x=>x.id===v.reference),false);
 const recent=filtered.recentLocal.find(x=>x.id===v.reference);
 assert(recent);assert.equal(recent.day,day);assert.equal(recent.barber,barber);
 for(const key of ["customer","phone","email","recipient","request_key","request_choice","view_token"])assert(!(key in recent));
 const upcoming=await (await h.call("owner","/api/dashboard?from="+today+"&to="+day,{cookie})).json();
 assert(upcoming.turns.some(x=>x.id===v.reference));
 assert.equal((await h.call("client","/api/dashboard")).status,404);
 assert.equal((await h.call("owner","/api/dashboard")).status,401);
});

await test("Booking quota: four concurrent mixed cash/MP requests for equivalent numbers allow only three",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const phones=["(341) 555-0101","+54 9 341 555 0101","0341 15 5550101","0054 341 5550101"];
 const bodies=phones.map((phone,i)=>({barber,service:"corte",day,start:600+60*i,customer:"Fixture",phone,email:"limit"+i+"@example.com",request_id:crypto.randomUUID()}));
 const call=(body,i)=>h.call("client",i%2?"/api/mp/start":"/api/request",{method:"POST",body,ip:"198.51.100."+String(i+50)});
 const responses=await Promise.all(bodies.map(call));
 const rejected=responses.findIndex(r=>r.status===409);
 assert(rejected>=0);assert.equal(responses.filter(r=>r.status===201).length,3);
 assert.equal((await responses[rejected].json()).code,"booking_limit");
 assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM appointments").get().n,3);
 assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM booking_emails").get().n,3);
 assert.equal(mpCalls.filter(x=>x.method==="POST"&&x.path==="/v1/orders").length,responses.filter((r,i)=>r.status===201&&i%2).length);
 const accepted=responses.findIndex(r=>r.status===201);
 assert.equal((await call(bodies[accepted],accepted)).status,200);
 assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM appointments").get().n,3);
 const different=await call({...bodies[rejected],phone:"3415550102",request_id:crypto.randomUUID()},rejected);
 assert.equal(different.status,201);
});

await test("Booking quota: existing bookings, cash cancellation, expiry, completed and past slots; manual override",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const base={barber,service:"corte",day,customer:"Fixture",phone:"3415550123",email:"quota@example.invalid"};
 let seq=0;const send=(start,extra={})=>h.call("client","/api/request",{method:"POST",ip:"198.51.100."+String(100+seq++),body:{...base,start,request_id:crypto.randomUUID(),...extra}});
 const first=await (await send(600)).json();
 const second=await (await send(660)).json();
 const third=await (await send(720)).json();
 assert.equal((await send(780)).status,409);
 // Seed the same lifecycle states a legacy appointment can have; preserve original records.
 const db=h.storage.db;
 db.prepare("UPDATE appointments SET status='cancelled' WHERE id=?").run(first.reference);
 const fourth=await (await send(780)).json();assert(fourth.ok);
 db.prepare("UPDATE appointments SET status='pending',expires=? WHERE id=?").run(Date.now()-1000,second.reference);
 const fifth=await (await send(840)).json();assert(fifth.ok);
 assert.equal(db.prepare("SELECT status FROM appointments WHERE id=?").get(second.reference).status,"expired");
 db.prepare("UPDATE appointments SET status='done' WHERE id=?").run(third.reference);
 const sixth=await (await send(900)).json();assert(sixth.ok);
 db.prepare("UPDATE appointments SET day='2000-01-01' WHERE id=?").run(fourth.reference);
 const seventh=await (await send(960)).json();assert(seventh.ok);
 assert.equal((await send(1020)).status,409);
 const override=await h.call("owner","/api/book",{method:"POST",cookie,body:{...base,start:1020,request_id:crypto.randomUUID()}});
 assert.equal(override.status,201);
});

await test("Booking quota: pending live hold consumes quota; sandbox orders do not and are not blocked",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const base={barber,service:"corte",day,customer:"Fixture",phone:"3415550124",email:"quota@example.com"};
 const send=(path,start)=>h.call("client",path,{method:"POST",body:{...base,start,request_id:crypto.randomUUID()}});
 assert.equal((await send("/api/request",600)).status,201);
 assert.equal((await send("/api/request",660)).status,201);
 const online=await send("/api/mp/start",720);assert.equal(online.status,201);
 const v=await online.json();
 assert.equal(v.booking,"pending");
 assert.equal((await send("/api/mp/start",780)).status,409);
 // A protected online hold cannot evade quota merely by running past its timeout.
 h.storage.db.prepare("UPDATE appointments SET expires=? WHERE id=?").run(Date.now()-1000,v.reference);
 assert.equal((await send("/api/request",780)).status,409);
 // Same database, switch to simulated sandbox config.
 h.env.MP_MODE="test";h.env.MP_ACCESS_TOKEN=MP_TEST_TOKEN;mpModeSim="test";
 const sandbox=await send("/api/mp/start",780);
 assert.equal(sandbox.status,201);assert.equal((await sandbox.json()).mode,"test");
 // Release live hold without modifying the sandbox record.
 h.storage.db.prepare("UPDATE appointments SET status='cancelled' WHERE id=?").run(v.reference);
 assert.equal((await send("/api/request",840)).status,201);
});

await test("Booking quota: a visit still underway today counts until its scheduled end",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const base={barber,service:"corte",day,customer:"Fixture",phone:"3415550125",email:"quota2@example.invalid"};
 const send=(start,ip)=>h.call("client","/api/request",{method:"POST",ip,body:{...base,start,request_id:crypto.randomUUID()}});
 const first=await (await send(600,"198.51.100.80")).json();
 assert.equal((await send(660,"198.51.100.81")).status,201);
 assert.equal((await send(720,"198.51.100.82")).status,201);
 const local=new Date(Date.now()-10800000),today=local.toISOString().slice(0,10),minute=local.getUTCHours()*60+local.getUTCMinutes();
 const db=h.storage.db;
 db.prepare("UPDATE appointments SET day=?,start=?,duration=? WHERE id=?").run(today,minute,40,first.reference);
 assert.equal((await send(780,"198.51.100.83")).status,409);
 db.prepare("UPDATE appointments SET start=?,duration=1 WHERE id=?").run(minute-1,first.reference);
 assert.equal((await send(780,"198.51.100.84")).status,201);
});

await test("Owner archive: only terminal unpaid rows, reversible, records & totals stay, staff denied",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const body={barber,service:"corte",day,start:600,customer:"Archive fixture",phone:"3415550126",email:"archive2@example.invalid",request_id:crypto.randomUUID()};
 const v=await (await h.call("client","/api/request",{method:"POST",body})).json();
 const db=h.storage.db;
 const version=()=>db.prepare("SELECT version FROM appointments WHERE id=?").get(v.reference).version;
 const act=(action,extra={})=>h.call("owner","/api/appointment",{method:"POST",cookie,body:{id:v.reference,version:version(),action,...extra}});
 assert.equal((await act("archive")).status,409);
 assert.equal((await act("state",{status:"cancelled"})).status,200);
 const oldVersion=version();
 assert.equal((await h.call("owner","/api/appointment",{method:"POST",body:{id:v.reference,version:oldVersion,action:"archive"}})).status,401);
 const staffLogin=await serve(new Request(OWNER_ORIGIN+"/api/login",{method:"POST",headers:{Origin:OWNER_ORIGIN,"Content-Type":"application/json","cf-connecting-ip":"203.0.113.111"},body:JSON.stringify({role:"staff",barber,password:"test-barber-password-2026"})}),h.env,"staff","<html>staff</html>");
 const staffCookie=staffLogin.headers.get("set-cookie").split(";")[0];
 const staffAction=await serve(new Request(OWNER_ORIGIN+"/api/appointment",{method:"POST",headers:{Origin:OWNER_ORIGIN,"Content-Type":"application/json",Cookie:staffCookie},body:JSON.stringify({id:v.reference,version:oldVersion,action:"archive"})}),h.env,"staff","<html>staff</html>");
 assert.equal(staffAction.status,403);
 assert.equal((await act("archive")).status,200);
 const snapshot=await (await h.call("owner","/api/dashboard?from="+day+"&to="+day,{cookie})).json();
 assert.equal(snapshot.turns.length,1);assert(snapshot.turns[0].archived_at>0);
 assert.equal(snapshot.turns[0].status,"cancelled");assert.equal(snapshot.turns[0].archive_block,"");
 assert.equal(db.prepare("SELECT COUNT(*) n FROM booking_emails WHERE appointment=?").get(v.reference).n,1);
 assert.equal((await act("restore",{version:oldVersion})).status,409);
 assert.equal((await act("restore")).status,200);
 assert.equal(db.prepare("SELECT archived_at FROM appointments WHERE id=?").get(v.reference).archived_at,0);
 db.prepare("UPDATE appointments SET status='expired',paid=100 WHERE id=?").run(v.reference);
 assert.equal((await act("archive")).status,409);
 db.prepare("UPDATE appointments SET paid=0 WHERE id=?").run(v.reference);
 assert.equal((await act("archive")).status,200);
});

await test("Owner payment verification: recover unknown order by read-only search; no POST even after expiry; unpaid archival and late payment restores",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 mpDropCreateResponseAfterAccept=true;
 const r=await h.call("client","/api/mp/start",{method:"POST",body:{barber,service:"corte",day,start:660,customer:"Fixture",phone:"3415550127",email:"archive@example.com",request_id:crypto.randomUUID()}});
 assert.equal(r.status,202);const v=await r.json();
 const db=h.storage.db,oid=[...mpOrders.keys()][0];
 db.prepare("UPDATE appointments SET expires=? WHERE id=?").run(Date.now()-60000,v.reference);
 const version=()=>db.prepare("SELECT version FROM appointments WHERE id=?").get(v.reference).version;
 const archive=()=>h.call("owner","/api/appointment",{method:"POST",cookie,body:{id:v.reference,version:version(),action:"archive"}});
 const check=()=>h.call("owner","/api/mp/check",{method:"POST",cookie,body:{id:v.reference}});
 assert.equal((await archive()).status,409);
 mpSearchReturnEmpty=true;let before=mpCalls.length;
 const absent=await check();assert.equal(absent.status,409);assert.match((await absent.json()).error,/no encontró.*no confirma/);
 assert(mpCalls.slice(before).every(c=>c.method==="GET"));
 mpSearchReturnEmpty=false;mpForceNetworkError=true;
 assert.equal((await check()).status,503);mpForceNetworkError=false;
 before=mpCalls.length;
 const found=await check();assert.equal(found.status,200);assert.equal((await found.json()).state,"checkout");
 assert(mpCalls.slice(before).some(c=>c.path==="/v1/orders"));assert(mpCalls.slice(before).every(c=>c.method==="GET"));
 assert.equal(db.prepare("SELECT order_id FROM mp_orders WHERE appointment=?").get(v.reference).order_id,oid);
 // Even terminal order with possible partial money cannot be archived.
 const order=mpOrders.get(oid);order.status="canceled";order.status_detail="canceled";order.total_paid_amount="1000.00";order.last_updated_date=new Date(Date.now()+1000).toISOString();
 assert.equal((await check()).status,200);assert.equal((await archive()).status,409);
 order.total_paid_amount="0.00";order.last_updated_date=new Date(Date.now()+2000).toISOString();
 assert.equal((await check()).status,200);
 assert.equal((await archive()).status,200);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM mp_orders WHERE appointment=?").get(v.reference).n,1);
 // Verified late capture: business rule leaves cancelled/expired conflict in
 // review or reactivates if available; either way archive must clear.
 order.status="processed";order.status_detail="accredited";order.total_paid_amount="20000.00";order.last_updated_date=new Date(Date.now()+3000).toISOString();
 await h.sendMPWebhook(oid);
 assert.equal(db.prepare("SELECT archived_at FROM appointments WHERE id=?").get(v.reference).archived_at,0);
 const m=db.prepare("SELECT state,captured FROM mp_orders WHERE appointment=?").get(v.reference);
 assert.equal(m.captured,20000);assert(["paid","review"].includes(m.state));
});

await test("Owner archive UI: actual owner entry point exposes mobile-width control and check without order",async()=>{
 const h=createHarness();
 const page=await ownerWorker.fetch(new Request(OWNER_ORIGIN),h.env);
 assert.equal(page.status,200);const html=await page.text();
 assert(html.includes('id="archive-view"'));assert(html.includes('Mostrar solo turnos archivados'));
 assert(html.includes("Archivar turno"));assert(html.includes("Restaurar"));assert(html.includes("const check=isOwner&&t.mp_state?"));
 assert(html.includes("Orden sin localizar; buscar por referencia interna."));
 assert(/min-height:44px[^"]*" hidden><input type="checkbox" id="archive-view"/.test(html));
 const {Script}=await import("node:vm");
 for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))if(match[1].trim())new Script(match[1]);
});

await test("Owner mail diagnostics: full saved address and acceptance timestamp private to owner, no raw errors; inbox never promised",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const recipient="mail-fixture@example.invalid";
 const body={barber,service:"corte",day,start:600,customer:"Mail fixture",phone:"3415550129",email:recipient,request_id:crypto.randomUUID()};
 const response=await h.call("client","/api/request",{method:"POST",body});assert.equal(response.status,201);const v=await response.json();
 const db=h.storage.db;
 const sentAt=Date.now();
 db.prepare("UPDATE booking_emails SET state='sent',provider='google_apps_script',sent_at=?,last_error='synthetic-internal-error',message_id='synthetic-provider-id' WHERE appointment=?").run(sentAt,v.reference);
 const dashboard=()=>h.call("owner","/api/dashboard?from="+day+"&to="+day,{cookie});
 const row=(await (await dashboard()).json()).turns[0];
 assert.equal(row.mail_delivery.contact_email,recipient);
 assert.equal(row.mail_delivery.accepted_at,sentAt);
 assert.equal(row.mail_delivery.state,"accepted");
 assert.match(row.mail_delivery.label,/recepción no verificada/);
 assert(!JSON.stringify(row).includes("synthetic-internal-error"));
 assert(!JSON.stringify(row).includes("synthetic-provider-id"));
 const staffLogin=await serve(new Request(OWNER_ORIGIN+"/api/login",{method:"POST",headers:{Origin:OWNER_ORIGIN,"Content-Type":"application/json","cf-connecting-ip":"203.0.113.111"},body:JSON.stringify({role:"staff",barber,password:"test-barber-password-2026"})}),h.env,"staff","<html>staff</html>");
 const staffCookie=staffLogin.headers.get("set-cookie").split(";")[0];
 const staffResponse=await serve(new Request(OWNER_ORIGIN+"/api/dashboard?from="+day+"&to="+day,{headers:{Cookie:staffCookie}}),h.env,"staff","<html>staff</html>");
 const staffRow=(await staffResponse.json()).turns[0];
 assert(!("mail_delivery" in staffRow));assert(!JSON.stringify(staffRow).includes(recipient));
 const ownLookup=await h.call("client","/api/booking",{method:"POST",body:{lookup:v.lookup}});
 assert.equal(ownLookup.status,200);const lookup=await ownLookup.text();assert(!lookup.includes("mail_delivery")&&!lookup.includes(recipient));
 const pub=await (await h.call("client","/api/public")).text();assert(!pub.includes(recipient)&&!pub.includes("mail_delivery"));
 const next=Date.now()+60000;
 for(const [state,retry,expected] of [["queued",next,"queued"],["failed",next,"retry"],["failed",0,"failed"],["ambiguous_halted",0,"ambiguous"]]){
   db.prepare("UPDATE booking_emails SET state=?,next_retry=?,last_error='synthetic-internal-error' WHERE appointment=?").run(state,retry,v.reference);
   const m=(await (await dashboard()).json()).turns[0].mail_delivery;
   assert.equal(m.state,expected);assert.equal(m.accepted_at,null);assert(!JSON.stringify(m).includes("synthetic-internal-error"));
 }
 const page=await (await ownerWorker.fetch(new Request(OWNER_ORIGIN),h.env)).text();
 assert(page.includes("E(mailInfo.contact_email)"));assert(page.includes("mailInfo.accepted_at"));assert(page.includes("overflow-wrap:anywhere"));
});

await test("Email rollout: old attempted Gmail rows retain exact legacy template + ID, new unattempted use unique lightweight subject",async()=>{
 const h=createHarness(googleEnv({GOOGLE_MAIL_SHARED_SECRET:""})),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const legacy=await googleBook(h,cookie,barber,600,"legacy@example.com"),fresh=await googleBook(h,cookie,barber,660,"fresh@example.com");
 const oldKey=crypto.randomUUID(),now=Date.now(),db=h.storage.db;
 const appt=db.prepare("SELECT * FROM appointments WHERE id=?").get(legacy.reference);
 const prior=buildConfirmationEmail({id:appt.id,code:legacy.code,customer:appt.customer,serviceName:appt.service_name,barberName:"Barbero Uno",day:appt.day,start:appt.start,duration:appt.duration,viewToken:legacy.lookup,clientOrigin:"https://santinos-nueva-clientes.s15472173.workers.dev",localPaymentDue:appt.price,templateVersion:1});
 assert.equal(prior.subject,CONFIRMATION_SUBJECT);assert(prior.htmlContent.includes("<img "));
 db.prepare("UPDATE booking_emails SET state='ambiguous',provider='google_apps_script',template_version=1,attempts=1,idempotency_key=?,idem_started_at=?,ambiguous_since=?,next_retry=? WHERE appointment=?").run(oldKey,now-1000,now-1000,now-1,legacy.reference);
 googleDelivered.set(oldKey,{id:oldKey,subject:prior.subject,html:prior.htmlContent,text:prior.textContent});
 Object.assign(h.env,googleEnv());dueMail(h,fresh.reference);await h.doObj.alarm();await h.ctx.flush();
 const oldPost=googlePosts.find(p=>p.id===oldKey),newPost=googlePosts.find(p=>p.to==="fresh@example.com");
 assert(oldPost&&newPost);assert.equal(oldPost.subject,prior.subject);assert.equal(oldPost.html,prior.htmlContent);assert.equal(oldPost.text,prior.textContent);
 assert.equal(googleDelivered.size,2);assert.equal(mailRow(h,legacy.reference).template_version,1);assert.equal(mailRow(h,fresh.reference).template_version,2);
 assert.equal(newPost.subject,confirmationSubject(fresh.code));assert(!newPost.html.includes("<img "));
 assert.equal(mailRow(h,legacy.reference).state,"sent");assert.equal(mailRow(h,fresh.reference).state,"sent");
});

await test("Email rollout: ambiguous Brevo legacy subject reconciles without another POST",async()=>{
 const h=createHarness({BREVO_API_KEY:"",BREVO_SENDER_EMAIL:""}),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const v=await googleBook(h,cookie,barber,600,"legacy-brevo@example.com");
 const now=Date.now(),oldKey=crypto.randomUUID(),db=h.storage.db;
 db.prepare("UPDATE booking_emails SET state='ambiguous',provider='brevo',template_version=1,attempts=1,idempotency_key=?,idem_started_at=?,ambiguous_since=?,next_retry=? WHERE appointment=?").run(oldKey,now-1000,now-1000,now-1,v.reference);
 brevoDelivered.push({messageId:"<legacy@brevo.example>",uuid:crypto.randomUUID(),email:"legacy-brevo@example.com",subject:CONFIRMATION_SUBJECT,tags:["santino-appt-"+v.reference],date:new Date().toISOString(),body:"legacy"});
 Object.assign(h.env,{BREVO_API_KEY:BREVO_KEY,BREVO_SENDER_EMAIL:BREVO_SENDER});await h.doObj.alarm();await h.ctx.flush();
 assert.equal(mailRow(h,v.reference).state,"sent");assert.equal(mailRow(h,v.reference).template_version,1);
 assert.equal(brevoPostCalls.length,0);assert.equal(brevoDelivered.length,1);
});

await test("Delivery: missing customer email is rejected before creating a booking",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const r=await h.call("client","/api/request",{method:"POST",body:{barber,service:"corte",day:h.nextOpenDay(3),start:600,customer:"Fixture",phone:"3410000000",request_id:crypto.randomUUID()}});
 assert.equal(r.status,400);assert.equal(h.storage.db.prepare("SELECT COUNT(*) n FROM appointments").get().n,0);assert.equal(brevoPostCalls.length,0);
});
await test("Delivery: retry cannot silently change the recipient",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const body={barber,service:"corte",day:h.nextOpenDay(3),start:600,customer:"Fixture",phone:"3410000000",email:"one@example.invalid",request_id:crypto.randomUUID()};
 const a=await h.call("client","/api/request",{method:"POST",body});assert.equal(a.status,201);
 const b=await h.call("client","/api/request",{method:"POST",body:{...body,email:"two@example.invalid"}});assert.equal(b.status,409);assert.equal(brevoPostCalls.length,1);
});
await test("Delivery: acceptance is checked without resending, visible only to owner",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const v=await googleBook(h,cookie,barber,600,"delivery@example.invalid"),m=mailRow(h,v.reference);
 assert.equal(m.delivery_state,"accepted");assert(m.delivery_next_check>0);
 brevoEventRows=[{messageId:m.message_id,email:"delivery@example.invalid",event:"delivered",date:new Date().toISOString()}];
 h.storage.db.prepare("UPDATE booking_emails SET delivery_next_check=? WHERE appointment=?").run(Date.now()-1,v.reference);
 await h.doObj.alarm();await h.ctx.flush();
 const after=mailRow(h,v.reference);assert.equal(after.delivery_state,"delivered");assert.equal(after.delivery_next_check,0);assert.equal(brevoPostCalls.length,1);assert.equal(brevoEventCalls,1);
 const dashboard=await (await h.call("owner","/api/dashboard?from="+v.day+"&to="+v.day,{cookie})).json();
 assert.equal(dashboard.turns[0].mail_delivery.state,"delivered");
 const pub=await (await h.call("client","/api/booking",{method:"POST",body:{lookup:v.lookup}})).text();
 assert(!pub.includes("delivery_event_at")&&!pub.includes("delivery@example.invalid"));
});
await test("Delivery: bounce is surfaced, never automatically resent",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const v=await googleBook(h,cookie,barber,600,"bounce@example.invalid"),m=mailRow(h,v.reference);
 brevoEventRows=[{messageId:m.message_id,email:"bounce@example.invalid",event:"hard_bounce",date:new Date().toISOString()}];
 h.storage.db.prepare("UPDATE booking_emails SET delivery_next_check=? WHERE appointment=?").run(Date.now()-1,v.reference);
 await h.doObj.alarm();await h.ctx.flush();
 assert.equal(mailRow(h,v.reference).delivery_state,"bounced");assert.equal(mailRow(h,v.reference).delivery_next_check,0);
 await h.doObj.alarm();await h.ctx.flush();assert.equal(brevoPostCalls.length,1);
});
await test("Delivery: event rate limits defer checks without resending",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const v=await googleBook(h,cookie,barber),before=Date.now();brevoEventStatus=429;
 h.storage.db.prepare("UPDATE booking_emails SET delivery_next_check=? WHERE appointment=?").run(before-1,v.reference);
 await h.doObj.alarm();await h.ctx.flush();const m=mailRow(h,v.reference);
 assert(m.delivery_next_check>=before+120000);assert.equal(m.delivery_checks,0);assert.equal(brevoPostCalls.length,1);
});
await test("Delivery: missing configuration cannot spin alarms",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const v=await googleBook(h,cookie,barber);
 h.env.BREVO_API_KEY="";
 h.storage.db.prepare("UPDATE booking_emails SET delivery_next_check=? WHERE appointment=?").run(Date.now()-1,v.reference);
 await h.doObj.alarm();await h.ctx.flush();assert(mailRow(h,v.reference).delivery_next_check>Date.now()+200000);assert.equal(brevoEventCalls,0);
});
await test("Delivery: repair only recent never-attempted confirmed outbox rows",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie);
 const v=await googleBook(h,cookie,barber,600,"repair@example.invalid");
 const db=h.storage.db;
 // Simulate a crash between legacy state transition and enqueue, without a prior send.
 db.prepare("UPDATE booking_emails SET state='idle',attempts=0,sent_at=0,provider='',idempotency_key='',ambiguous_since=0,next_retry=0,delivery_next_check=0 WHERE appointment=?").run(v.reference);
 brevoPostCalls.length=0;brevoDelivered.length=0;brevoIdemMap.clear();
 await h.doObj.alarm();await h.ctx.flush();assert.equal(mailRow(h,v.reference).state,"sent");assert.equal(brevoPostCalls.length,1);
 db.prepare("UPDATE booking_emails SET state='idle',attempts=1,sent_at=0,delivery_next_check=0 WHERE appointment=?").run(v.reference);
 await h.doObj.alarm();await h.ctx.flush();assert.equal(brevoPostCalls.length,1);
});

await test("New online bookings hold for eight minutes and send one confirmation after verified payment",async()=>{
 const h=createHarness(),cookie=await h.ownerCookie(),barber=await h.seedBarber(cookie),day=h.nextOpenDay(3);
 const response=await h.call("client","/api/mp/start",{method:"POST",body:{barber,service:"corte",day,start:660,customer:"Fixture",phone:"3415550118",email:"eight-minutes@example.com",request_id:crypto.randomUUID()}});
 assert.equal(response.status,201);const v=await response.json();
 const appt=h.storage.db.prepare("SELECT created,expires,status FROM appointments WHERE id=?").get(v.reference);
 assert.equal(appt.expires-appt.created,8*60000);assert.equal(appt.status,"pending");
 const post=mpCalls.find(c=>c.method==="POST"&&c.path==="/v1/orders");
 assert.equal(post.body.expiration_time,"PT8M");assert.equal(brevoPostCalls.length,0);
 const oid=[...mpOrders.keys()][0],order=mpOrders.get(oid);
 order.status="processed";order.status_detail="accredited";order.total_paid_amount="20000.00";
 order.last_updated_date=new Date(Date.now()+1000).toISOString();
 await h.sendMPWebhook(oid);await h.ctx.flush();
 const status=await (await h.call("client","/api/mp/status",{method:"POST",body:{lookup:v.lookup}})).json();
 assert.equal(status.booking,"booked");assert.equal(status.payment,"paid");
 assert.equal(brevoPostCalls.length,1);assert.equal(brevoPostCalls[0].to[0].email,"eight-minutes@example.com");
});
