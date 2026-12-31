import {retryAfterMs} from "./mail-delivery.js";
// Transactional reservation confirmation emails via Brevo REST API + RFC 5545 (.ics) / Google Calendar links.
// IMPORTANT: These emails are reservation confirmations only — never payment receipts or invoices.
import { emailOK } from "./mp-prueba.js";

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
export const DEFAULT_CLIENT_ORIGIN = "https://santinos-nueva-clientes.s15472173.workers.dev";
const ADDRESS = "Av. Pellegrini 1648, Rosario";
const MAPS_URL = "https://www.google.com/maps/search/?api=1&query=Av.+Pellegrini+1648%2C+Rosario";
const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"
];

// Legacy exact subject remains accepted for already-attempted mail.
export const CONFIRMATION_SUBJECT = "Santino’s | Tu turno está confirmado";
export const confirmationSubject=(code,version=2)=>[2,3].includes(version)&&typeof code==="string"&&/^SNT-[A-F0-9]{8}$/.test(code)&&code.length===12?CONFIRMATION_SUBJECT+" · "+code:CONFIRMATION_SUBJECT;
export const validConfirmationSubject=subject=>typeof subject==="string"&&(subject===CONFIRMATION_SUBJECT||(subject.length===CONFIRMATION_SUBJECT.length+15&&subject===confirmationSubject(subject.slice(-12))));

export function brevoConfig(env) {
  const apiKey = typeof env?.BREVO_API_KEY === "string" ? env.BREVO_API_KEY.trim() : "";
  const senderEmail = typeof env?.BREVO_SENDER_EMAIL === "string" ? env.BREVO_SENDER_EMAIL.trim() : "";
  if (apiKey.length < 16 || !emailOK(senderEmail)) return null;
  return { apiKey, senderEmail, senderName: "Santino’s Barbería", templateId:String(env?.BREVO_TEMPLATE_ID||"")==="6"?6:null };
}

export function safeHttpsOrigin(value) {
  try {
    const u = new URL(String(value || ""));
    if (u.protocol !== "https:" || u.username || u.password) return "";
    return u.origin;
  } catch {
    return "";
  }
}

const clock = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

export function formatLongDate(isoDay) {
  if (typeof isoDay !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) return String(isoDay || "");
  const dt = new Date(isoDay + "T12:00:00Z");
  if (!Number.isFinite(dt.getTime())) return isoDay;
  return `${DAYS[dt.getUTCDay()]} ${dt.getUTCDate()} de ${MONTHS[dt.getUTCMonth()]} de ${dt.getUTCFullYear()}`;
}

const escHTML = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
}[c]));

const escICS = (v) => String(v ?? "")
  .replace(/\\/g, "\\\\")
  .replace(/;/g, "\\;")
  .replace(/,/g, "\\,")
  .replace(/\r?\n/g, "\\n");

const toICSDate = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

export function calendarData({ id, code, serviceName, barberName, day, start, duration, viewToken, clientOrigin, demo = false }) {
  const startMs = Date.parse(`${day}T${clock(start)}:00-03:00`);
  const endMs = startMs + Math.max(15, Number(duration) || 30) * 60000;
  const startUTC = toICSDate(startMs);
  const endUTC = toICSDate(endMs);
  const stampUTC = toICSDate(Date.now());
  const origin = safeHttpsOrigin(clientOrigin);
  const turnUrl = origin ? `${origin}/?turno=${encodeURIComponent(viewToken)}` : "";
  const summary = `Turno en Santino’s · ${serviceName}`;
  const detailsLines = [
    demo ? "DEMOSTRACIÓN · no existe una reserva real" : `Reserva confirmada en Santino’s Barbería`,
    `Servicio: ${serviceName}`,
    `Barbero: ${barberName}`,
    `Duración: ${duration} min`,
    `Código de reserva: ${code}`,
    `Dirección: ${ADDRESS}`
  ];
  if (turnUrl) detailsLines.push(`Ver mi turno: ${turnUrl}`);
  const detailsText = detailsLines.join("\n");

  const gParams = new URLSearchParams({
    action: "TEMPLATE",
    text: summary,
    dates: `${startUTC}/${endUTC}`,
    ctz: "America/Argentina/Buenos_Aires",
    location: `Santino’s Barbería, ${ADDRESS}, Santa Fe`,
    details: detailsText
  });
  const googleUrl = `https://calendar.google.com/calendar/render?${gParams.toString()}`;
  const appleUrl = origin ? `${origin}/api/calendar.ics?turno=${encodeURIComponent(viewToken)}` : "";

  const icsLines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Santinos Barberia//Turnos//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:santino-${String(id || code)}@santinos.ar`,
    `DTSTAMP:${stampUTC}`,
    `DTSTART:${startUTC}`,
    `DTEND:${endUTC}`,
    `SUMMARY:${escICS(summary)}`,
    `LOCATION:${escICS(`Santino’s Barbería, ${ADDRESS}`)}`,
    `DESCRIPTION:${escICS(detailsText)}`,
    ...(turnUrl ? [`URL:${turnUrl}`] : []),
    demo ? "STATUS:TENTATIVE" : "STATUS:CONFIRMED",
    ...(!demo ? ["BEGIN:VALARM","TRIGGER:-PT1H","ACTION:DISPLAY",`DESCRIPTION:${escICS(`Recordatorio: tenés turno en Santino’s (${serviceName})`)}`,"END:VALARM"] : []),
    "END:VEVENT",
    "END:VCALENDAR"
  ];
  // RFC 5545: fold at 75 octets, preserving UTF-8 code points.
  const enc = new TextEncoder();
  const fold = line => {
    let result="", length=0;
    for(const ch of line){
      const n=enc.encode(ch).length;
      if(length+n>75){result+="\r\n ";length=1;}
      result+=ch;length+=n;
    }
    return result;
  };
  return { googleUrl, appleUrl, ics: icsLines.map(fold).join("\r\n") + "\r\n", startUTC, endUTC };
}

function buildLegacyConfirmationEmail({ id, code, customer, serviceName, barberName, day, start, duration, viewToken, clientOrigin, localPaymentDue = null, demo = false }) {
  const origin = safeHttpsOrigin(clientOrigin) || DEFAULT_CLIENT_ORIGIN;
  const longDate = formatLongDate(day);
  const hourStr = `${clock(start)} hs`;
  const durStr = `${duration} min`;
  const viewUrl = demo ? origin + "/" : `${origin}/?turno=${encodeURIComponent(viewToken)}`;
  const logoUrl = "https://santinos-nueva.s15472173.workers.dev/assets/logo.jpg";
  const editorialUrl = "https://santinos-nueva.s15472173.workers.dev/assets/email-tools.jpg";
  const cal = calendarData({ id, code, serviceName: demo ? "PRUEBA · " + serviceName : serviceName, barberName, day, start, duration, viewToken, clientOrigin: demo ? "" : origin, demo });
  const appleUrl = demo ? "https://santinos-nueva.s15472173.workers.dev/assets/email-demo.ics" : cal.appleUrl;
  const ctaLabel = demo ? "Abrir sitio de turnos (demo)" : "Consultar mi turno";

  const safeCustomer = escHTML(customer);
  const safeService = escHTML(serviceName);
  const safeBarber = escHTML(barberName);
  const safeDate = escHTML(longDate);
  const safeHour = escHTML(hourStr);
  const safeDuration = escHTML(durStr);
  const safeCode = escHTML(code);
  const safeAddr = escHTML(ADDRESS);
  // Only the backend supplies this field for local reservations, from saved price
  // minus saved payments. Mercado Pago confirmations retain their existing format.
  const payAtShop = Number.isInteger(localPaymentDue) && localPaymentDue >= 0;
  const cashAmount = payAtShop ? "$ " + localPaymentDue.toLocaleString("es-AR") : "";

  const sans = "Arial,Helvetica,sans-serif";
  const serif = "Georgia,'Times New Roman',serif";
  const display = "Impact,'Arial Black','Arial Narrow',Arial,sans-serif";
  const mono = "'Courier New',Courier,monospace";
  const button = (href,label,primary=false) => `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 10px;width:100%;">
      <tr><td align="center" bgcolor="${primary ? "#c8ff3d" : "#222219"}" style="border-radius:10px;border:1px solid ${primary ? "#c8ff3d" : "#666d45"};">
      <a href="${escHTML(href)}" target="_blank" style="display:block;padding:15px 10px;line-height:22px;font-family:${sans};font-size:17px;font-weight:bold;color:${primary ? "#101009" : "#f5f2eb"};text-decoration:none;border-radius:10px;">${label} &nbsp;↗</a>
      </td></tr>
    </table>`;
  const detail = (label,value) => `<tr><td style="padding:13px 0;border-bottom:1px solid #36352a;"><div style="font-family:${sans};font-size:12px;letter-spacing:1.6px;text-transform:uppercase;color:#c6c4b7;font-weight:bold;">${label}</div><div style="font-family:${sans};font-size:19px;line-height:1.4;color:#fffdf3;font-weight:bold;margin-top:5px;word-break:break-word;">${value}</div></td></tr>`;

  const htmlContent = `<!DOCTYPE html>
<html lang="es-AR">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHTML(CONFIRMATION_SUBJECT)}</title></head>
<body style="margin:0;padding:0;background:#10100c;color:#fffdf3;font-family:${sans};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${demo ? "PRUEBA DE DISEÑO — no es una reserva real. " : ""}${safeCustomer}, tu turno para ${safeService} está confirmado.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#10100c" style="width:100%;background-color:#10100c;">
<tr><td align="center" style="padding:14px 8px 28px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#191911" style="width:100%;max-width:560px;border:1px solid #383a29;border-radius:16px;background-color:#191911;">
<tr><td style="padding:20px 18px;border-bottom:1px solid #36382b;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td width="68"><img src="${escHTML(logoUrl)}" width="58" height="58" alt="Santino’s Barbería" style="display:block;border:0;border-radius:10px;width:58px;height:58px;"></td>
<td style="padding-left:12px;"><div style="font-family:${display};font-size:22px;line-height:1.12;letter-spacing:.5px;color:#fffdf3;">SANTINO’S<br>BARBERÍA</div><div style="font-family:${sans};font-size:11px;letter-spacing:2px;color:#c8ff3d;font-weight:bold;margin-top:5px;">ROSARIO · ESTILO PROPIO</div></td>
</tr></table>
</td></tr>
<tr><td style="padding:25px 18px 12px;">
${demo ? '<div style="padding:10px;margin-bottom:14px;background:#eaddb9;color:#191911;font-weight:bold;font-size:14px;">PRUEBA DE DISEÑO · SIN RESERVA REAL</div>' : ''}
<div style="font-family:${mono};font-size:13px;letter-spacing:1px;font-weight:bold;color:#c8ff3d;">✓ &nbsp; RESERVA CONFIRMADA</div>
<h1 style="font-family:${display};font-size:38px;line-height:1.03;letter-spacing:-.3px;margin:13px 0 8px;color:#fffdf3;">TU TURNO<br><span style="color:#c8ff3d;">ESTÁ CONFIRMADO.</span></h1>
<p style="font-family:${serif};font-style:italic;font-size:22px;line-height:1.25;color:#e5dfcc;margin:0 0 16px;">Tu estilo, tu momento.</p>
<p style="font-family:${sans};font-size:17px;line-height:1.55;color:#fffdf3;margin:0;">¡Hola, <strong>${safeCustomer}</strong>! Te esperamos en Santino’s. Acá tenés todo lo que necesitás para tu próximo corte.</p>
</td></tr>
<tr><td style="padding:10px 18px 18px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#c8ff3d" style="width:100%;border-radius:12px;background:#c8ff3d;">
<tr><td style="padding:16px;color:#11110b;">
<div style="font-family:${mono};font-weight:bold;font-size:13px;letter-spacing:1px;">TU PRÓXIMA VISITA</div>
<div style="font-family:${display};font-weight:bold;font-size:40px;line-height:1.05;margin:6px 0;">${safeHour}</div>
<div style="font-family:${sans};font-size:17px;line-height:1.35;font-weight:bold;">${safeDate}</div>
</td></tr></table>
</td></tr>
<tr><td style="padding:0 18px 18px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#222219" style="width:100%;border:1px solid #454735;border-radius:12px;">
<tr><td style="padding:12px 16px 14px;">
<div style="font-family:${mono};font-size:12px;color:#c6c4b7;letter-spacing:1px;font-weight:bold;">CÓDIGO DE RESERVA</div>
<div style="font-family:${mono};font-weight:bold;font-size:23px;color:#c8ff3d;line-height:1.25;margin:7px 0 2px;word-break:break-word;">${safeCode}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;">${detail("Cliente",safeCustomer)}${detail("Servicio",safeService)}${detail("Barbero",safeBarber)}${detail("Duración",safeDuration)}${payAtShop ? detail("Forma de pago","Pago en el local")+detail("Importe pendiente",escHTML(cashAmount)) : ""}${detail("Dirección",`<a href="${escHTML(MAPS_URL)}" style="color:#fffdf3;text-decoration:underline;">${safeAddr}</a>`)}</table>
</td></tr></table></td></tr>
<tr><td style="padding:0 18px 8px;">
${button(viewUrl,ctaLabel,true)}
<div style="font-family:${serif};font-style:italic;font-size:20px;color:#fffdf3;margin:15px 0 9px;">Guardá tu próxima visita.</div>
${button(cal.googleUrl,"Google Calendar")}
${button(appleUrl,"Apple Calendar · .ics")}
${button(MAPS_URL,"Cómo llegar · Google Maps")}
<p style="font-family:${sans};font-size:13px;line-height:1.5;color:#c6c4b7;margin:6px 0 16px;">Si usás iPhone, abrí el archivo .ics y elegí agregarlo a tu calendario.${demo ? " Los calendarios de esta prueba contienen un evento de demostración, no un turno reservado." : ""}</p>
</td></tr>
<tr><td style="padding:4px 18px 20px;"><img src="${escHTML(editorialUrl)}" width="522" alt="Fotografía editorial de herramientas de barbería" style="display:block;width:100%;max-width:522px;height:auto;border-radius:10px;border:0;"><p style="font-family:${mono};font-weight:bold;font-size:12px;letter-spacing:1.5px;color:#c8ff3d;margin:10px 0 0;">ESTILO. PRECISIÓN. SANTINO’S.</p></td></tr>
<tr><td style="padding:18px;border-top:1px solid #383a29;">
<p style="font-family:${serif};font-size:20px;color:#fffdf3;margin:0 0 10px;">¿Necesitás ayuda?</p>
<p style="font-family:${sans};font-size:16px;line-height:1.5;color:#e3e0d3;margin:0 0 15px;">Para consultas o reprogramaciones, escribinos por WhatsApp.</p>
${button("https://wa.me/5493416806705","Contactar a Santino’s")}
<p style="font-family:${sans};font-size:13px;line-height:1.6;color:#c6c4b7;margin:10px 0 0;">${demo ? "Mensaje de ejemplo, no acredita ninguna reserva." : payAtShop ? "Confirmación de reserva de turno, no acredita ningún pago." : "Confirmación de reserva de turno."}<br>Santino’s Barbería · ${safeAddr} · Santa Fe, Argentina</p>
</td></tr>
</table></td></tr></table></body></html>`;

  const textLines = [
    "SANTINO’S BARBERÍA",
    demo ? "PRUEBA DE DISEÑO · SIN RESERVA REAL" : "¡Tu turno está confirmado!",
    "",
    `Hola, ${customer}: te esperamos en Santino’s. Acá tenés los datos de tu reserva:`,
    "",
    `• Código de reserva: ${code}`,
    `• Cliente: ${customer}`,
    `• Servicio: ${serviceName}`,
    `• Barbero: ${barberName}`,
    `• Fecha: ${longDate}`,
    `• Hora: ${hourStr}`,
    `• Duración: ${durStr}`,
    ...(payAtShop ? ["• Forma de pago: Pago en el local", `• Importe pendiente: ${cashAmount}`] : []),
    `• Dirección: ${ADDRESS}`,
    "",
    `${ctaLabel}: ${viewUrl}`,
    `Cómo llegar (Google Maps): ${MAPS_URL}`,
    `Agregar a Google Calendar: ${cal.googleUrl}`,
    ...(appleUrl ? [`Agregar a Apple Calendar: ${appleUrl}`] : []),
    "",
    demo ? "Mensaje de demostración. No hay reserva ni cobro real." : payAtShop ? "Este correo confirma la reserva, no acredita ningún pago." : "Este correo es un comprobante de reserva de turno.",
    "Consultas o reprogramaciones: WhatsApp +54 9 341 680-6705.",
    `Santino’s Barbería · ${ADDRESS} · Santa Fe, Argentina`
  ];

  return {
    subject: CONFIRMATION_SUBJECT,
    htmlContent,
    textContent: textLines.join("\n")
  };
}

// Version 2: small, single-column, image-free HTML; same transactional
// details and functional links as the original. No tracking or external assets.
export function buildConfirmationEmail(input) {
  if(input.templateVersion===1)return buildLegacyConfirmationEmail(input);
  const {id,code,customer,serviceName,barberName,day,start,duration,viewToken,clientOrigin,localPaymentDue=null,demo=false}=input;
  const origin=safeHttpsOrigin(clientOrigin)||DEFAULT_CLIENT_ORIGIN;
  const viewUrl=demo?origin+"/":origin+"/?turno="+encodeURIComponent(viewToken);
  const cal=calendarData({id,code,serviceName:demo?"PRUEBA · "+serviceName:serviceName,barberName,day,start,duration,viewToken,clientOrigin:demo?"":origin,demo});
  const appleUrl=demo?"https://santinos-nueva.s15472173.workers.dev/assets/email-demo.ics":cal.appleUrl;
  const date=formatLongDate(day),hour=clock(start)+" hs",dur=duration+" min";
  const cash=Number.isInteger(localPaymentDue)&&localPaymentDue>=0;
  const amount=cash?"$ "+localPaymentDue.toLocaleString("es-AR"):"";
  const subject=demo?CONFIRMATION_SUBJECT:confirmationSubject(code);
  const cta=demo?"Abrir sitio de turnos (demo)":"Consultar mi turno";
  const wa="https://wa.me/5493416806705";
  const e=escHTML;
  const link=(url,label)=>'<a href="'+e(url)+'" style="color:#214000;text-decoration:underline;font-weight:bold">'+e(label)+'</a>';
  const htmlContent=`<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(subject)}</title></head>
<body style="margin:0;background:#f4f3ed;color:#191a16;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f3ed"><tr><td align="center" style="padding:12px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #deded4"><tr><td style="background:#171814;color:#fff;padding:20px 22px;border-bottom:5px solid #c8ff3d"><strong style="font-size:23px;letter-spacing:2px">SANTINO’S</strong><br><span style="font-size:12px;letter-spacing:3px;color:#c8ff3d">BARBERÍA · ROSARIO</span></td></tr>
<tr><td style="padding:22px">
${demo?'<p style="font-weight:bold;color:#713d00;background:#fff0bf;padding:10px">PRUEBA DE DISEÑO · SIN RESERVA REAL</p>':''}
<p style="font-size:12px;letter-spacing:1px;font-weight:bold;color:#365700;margin:0 0 7px">RESERVA CONFIRMADA</p>
<h1 style="font-size:27px;line-height:1.18;margin:0 0 14px">Tu turno está confirmado.</h1>
<p style="margin:0 0 16px">Hola, <strong>${e(customer)}</strong>. Te esperamos en Santino’s.</p>
<div style="padding:14px;background:#eef4db;border-left:4px solid #769a26;margin:0 0 16px"><strong style="font-size:22px">${e(hour)}</strong><br>${e(date)}</div>
<p style="margin:0 0 16px"><strong>Servicio:</strong> ${e(serviceName)}<br><strong>Barbero:</strong> ${e(barberName)}<br><strong>Duración:</strong> ${e(dur)}<br><strong>Código:</strong> ${e(code)}${cash?'<br><strong>Forma de pago:</strong> Pago en el local<br><strong>Importe pendiente:</strong> '+e(amount):''}<br><strong>Dirección:</strong> ${e(ADDRESS)}</p>
<p style="margin:20px 0"><a href="${e(viewUrl)}" style="display:inline-block;background:#c8ff3d;color:#171814;font-size:16px;line-height:24px;font-weight:bold;text-decoration:none;padding:13px 20px;border:1px solid #769a26;border-radius:5px">${e(cta)}</a></p>
<p style="margin:0 0 10px">Agregá el turno a tu calendario:<br>${link(cal.googleUrl,"Google Calendar")} · ${link(appleUrl,"Apple Calendar")}</p>
<p style="margin:0 0 10px">${link(MAPS_URL,"Cómo llegar")} · ${link(wa,"WhatsApp de Santino’s")}</p>
<p style="font-size:13px;color:#53574c;margin:18px 0 0">${demo?"Mensaje de demostración, no corresponde a una reserva real.":cash?"Este correo confirma tu reserva; no acredita ningún pago.":"Este correo confirma tu reserva de turno."}</p>
</td></tr></table></td></tr></table></body></html>`;
  const textContent=[
    "SANTINO’S BARBERÍA · ROSARIO",
    demo?"PRUEBA DE DISEÑO · SIN RESERVA REAL":"Tu turno está confirmado.",
    "", "Hola, "+customer+". Te esperamos en Santino’s.",
    date+" · "+hour,
    "Servicio: "+serviceName,"Barbero: "+barberName,"Duración: "+dur,"Código: "+code,
    ...(cash?["Forma de pago: Pago en el local","Importe pendiente: "+amount]:[]),
    "Dirección: "+ADDRESS,"",cta+": "+viewUrl,"Google Calendar: "+cal.googleUrl,"Apple Calendar: "+appleUrl,
    "Cómo llegar: "+MAPS_URL,"WhatsApp de Santino’s: "+wa,"",
    demo?"Mensaje de demostración, no corresponde a una reserva real.":cash?"Este correo confirma tu reserva; no acredita ningún pago.":"Este correo confirma tu reserva de turno."
  ].join("\n");
  const brevoParams={customer:String(customer||"Cliente"),hour,date,service:String(serviceName),barber:String(barberName),duration:dur,code:String(code),viewUrl,googleUrl:cal.googleUrl,appleUrl,paymentText:cash?"Pago en el local · Importe pendiente: "+amount:"Confirmación de reserva de turno."};
  return {subject,htmlContent,textContent,brevoParams};
}

// Brevo documents a 15-minute TTL. Leave a 3-minute safety margin.
export const BREVO_IDEMPOTENCY_WINDOW_MS = 12 * 60 * 1000;
const BREVO_EMAILS_URL = "https://api.brevo.com/v3/smtp/emails";
const safeMsgId = (raw) => {
  const s = typeof raw === "string" ? raw : "";
  return /^[A-Za-z0-9_.@<>-]{1,160}$/.test(s) ? s : "";
};

export async function sendBrevoEmail(cfg, { toEmail, toName, subject, htmlContent, textContent, idempotencyKey, appointmentId, brevoParams, templateVersion }) {
  if(templateVersion===3&&(!cfg.templateId||!brevoParams))return {ok:false,deduplicated:false,status:0,messageId:"",permanent:false,ambiguous:false,reason:"template_config_missing"};
  if(!validConfirmationSubject(subject))return {ok:false,deduplicated:false,status:0,messageId:"",permanent:true,ambiguous:false,reason:"invalid_confirmation_subject"};
  const payload = {
    sender: { name: cfg.senderName, email: cfg.senderEmail },
    to: [{ email: toEmail, name: toName || "Cliente" }],
    subject,
    htmlContent,
    textContent
  };
  if(templateVersion===3){
    delete payload.htmlContent; delete payload.textContent;
    payload.templateId=cfg.templateId; payload.params=brevoParams;
  }
  const customHeaders = {};
  if (idempotencyKey) customHeaders.idempotencyKey = idempotencyKey;
  if (appointmentId) customHeaders["X-Mailin-Custom"] = "santino_appt:" + appointmentId;
  if (Object.keys(customHeaders).length) payload.headers = customHeaders;
  payload.tags = appointmentId ? ["santino-confirm", "santino-appt-" + appointmentId] : ["santino-confirm"];

  try {
    const r = await fetch(BREVO_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "api-key": cfg.apiKey
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(12000)
    });
    let data = null;
    try { data = await r.json(); } catch {}
    if (r.ok) {
      return { ok: true, deduplicated: false, status: r.status, messageId: safeMsgId(data?.messageId), permanent: false, ambiguous: false, reason: "" };
    }
    if (data?.code === "duplicate_parameter" && (r.status === 400 || r.status === 409)) {
      return { ok: true, deduplicated: true, status: r.status, messageId: "", permanent: false, ambiguous: false, reason: "duplicate_parameter" };
    }
    if (r.status === 400 || r.status === 422) {
      return { ok: false, deduplicated: false, status: r.status, messageId: "", permanent: true, ambiguous: false, reason: `http_${r.status}` };
    }
    if ([401, 403, 429].includes(r.status)) {
      return { ok: false, deduplicated: false, status: r.status, messageId: "", permanent: false, ambiguous: false, retryAfterMs: retryAfterMs(r.headers.get("retry-after")), reason: `http_${r.status}` };
    }
    return { ok: false, deduplicated: false, status: r.status, messageId: "", permanent: false, ambiguous: true, reason: `http_${r.status}` };
  } catch {
    return { ok: false, deduplicated: false, status: 0, messageId: "", permanent: false, ambiguous: true, reason: "network_error" };
  }
}

export async function reconcileBrevoEmail(cfg, { appointmentId, toEmail, subject, code, viewToken, sinceMs }) {
  const now = Date.now();
  const baseSince = Math.min(sinceMs || now, now);
  const startDate = new Date(baseSince - 86400000).toISOString().slice(0, 10);
  const endDate = new Date(now).toISOString().slice(0, 10);
  const params = new URLSearchParams({
    email: toEmail,
    startDate,
    endDate,
    sort: "desc",
    limit: "20"
  });
  try {
    const r = await fetch(`${BREVO_EMAILS_URL}?${params.toString()}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        "api-key": cfg.apiKey
      },
      redirect: "error",
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) {
      return { state: "unknown", messageId: "", reason: `reconcile_http_${r.status}` };
    }
    let data = null;
    try { data = await r.json(); } catch { return { state: "unknown", messageId: "", reason: "reconcile_bad_json" }; }
    const list = Array.isArray(data?.transactionalEmails) ? data.transactionalEmails : [];
    const targetEmail = String(toEmail || "").toLowerCase();
    const targetTag = "santino-appt-" + appointmentId;
    const minTs = (sinceMs || 0) - 120000;
    const candidates = list.filter((item) => {
      if (String(item?.email || "").toLowerCase() !== targetEmail) return false;
      if (item?.subject && subject && item.subject !== subject) return false;
      if (item?.date) {
        const dt = Date.parse(item.date);
        if (Number.isFinite(dt) && sinceMs && dt < minTs) return false;
      }
      return true;
    }).slice(0, 5);

    for (const item of candidates) {
      if (Array.isArray(item?.tags) && item.tags.includes(targetTag)) {
        return { state: "sent", messageId: safeMsgId(item.messageId || item.uuid) };
      }
      const uuidVal = typeof item?.uuid === "string" ? item.uuid : "";
      if (/^[A-Za-z0-9-]{8,80}$/.test(uuidVal)) {
        try {
          const detailRes = await fetch(`${BREVO_EMAILS_URL}/${encodeURIComponent(uuidVal)}`, {
            method: "GET",
            headers: {
              accept: "application/json",
              "api-key": cfg.apiKey
            },
            redirect: "error",
            signal: AbortSignal.timeout(10000)
          });
          if (detailRes.ok) {
            const detailData = await detailRes.json().catch(() => null);
            const body = typeof detailData?.body === "string" ? detailData.body : "";
            if ((viewToken && body.includes(viewToken)) || (code && body.includes(code))) {
              return { state: "sent", messageId: safeMsgId(item.messageId || uuidVal) };
            }
          }
        } catch {}
      }
    }
    return { state: "not_found", messageId: "", reason: "not_indexed_yet" };
  } catch {
    return { state: "unknown", messageId: "", reason: "reconcile_network_error" };
  }
}

