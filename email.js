// Transactional reservation confirmation emails via Brevo REST API + RFC 5545 (.ics) / Google Calendar links.
// IMPORTANT: These emails are reservation confirmations only — never payment receipts or invoices.
import { emailOK } from "./mp-prueba.js";

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
const ADDRESS = "Av. Pellegrini 1648, Rosario";
const MAPS_URL = "https://www.google.com/maps/search/?api=1&query=Av.+Pellegrini+1648%2C+Rosario";
const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"
];

export const CONFIRMATION_SUBJECT = "Santino’s | Tu turno está confirmado";

export function brevoConfig(env) {
  const apiKey = typeof env?.BREVO_API_KEY === "string" ? env.BREVO_API_KEY.trim() : "";
  const senderEmail = typeof env?.BREVO_SENDER_EMAIL === "string" ? env.BREVO_SENDER_EMAIL.trim() : "";
  if (apiKey.length < 16 || !emailOK(senderEmail)) return null;
  return { apiKey, senderEmail, senderName: "Santino’s Barbería" };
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

export function calendarData({ id, code, serviceName, barberName, day, start, duration, viewToken, clientOrigin }) {
  const startMs = Date.parse(`${day}T${clock(start)}:00-03:00`);
  const endMs = startMs + Math.max(15, Number(duration) || 30) * 60000;
  const startUTC = toICSDate(startMs);
  const endUTC = toICSDate(endMs);
  const stampUTC = toICSDate(Date.now());
  const origin = safeHttpsOrigin(clientOrigin);
  const turnUrl = origin ? `${origin}/?turno=${encodeURIComponent(viewToken)}` : "";
  const summary = `Turno en Santino’s · ${serviceName}`;
  const detailsLines = [
    `Reserva confirmada en Santino’s Barbería`,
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
    "STATUS:CONFIRMED",
    "BEGIN:VALARM",
    "TRIGGER:-PT1H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escICS(`Recordatorio: tenés turno en Santino’s (${serviceName})`)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR"
  ];
  return { googleUrl, appleUrl, ics: icsLines.join("\r\n") + "\r\n", startUTC, endUTC };
}

export function buildConfirmationEmail({ id, code, customer, serviceName, barberName, day, start, duration, viewToken, clientOrigin }) {
  const origin = safeHttpsOrigin(clientOrigin);
  const longDate = formatLongDate(day);
  const hourStr = `${clock(start)} hs`;
  const durStr = `${duration} min`;
  const viewUrl = origin ? `${origin}/?turno=${encodeURIComponent(viewToken)}` : MAPS_URL;
  const logoUrl = origin ? `${origin}/assets/logo.jpg` : "";
  const editorialUrl = "https://santinos-nueva.s15472173.workers.dev/assets/email-tools.jpg";
  const cal = calendarData({ id, code, serviceName, barberName, day, start, duration, viewToken, clientOrigin: origin });

  const safeCustomer = escHTML(customer);
  const safeService = escHTML(serviceName);
  const safeBarber = escHTML(barberName);
  const safeDate = escHTML(longDate);
  const safeHour = escHTML(hourStr);
  const safeDuration = escHTML(durStr);
  const safeCode = escHTML(code);
  const safeAddr = escHTML(ADDRESS);

  const row = (label, value, highlight = false) => `
    <tr>
      <td style="padding:11px 0;border-bottom:1px solid #28241a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:0.06em;text-transform:uppercase;color:#b8b2a6;vertical-align:top;">${label}</td>
      <td align="right" style="padding:11px 0 11px 12px;border-bottom:1px solid #28241a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:${highlight ? "18px" : "16px"};font-weight:${highlight ? "700" : "600"};color:${highlight ? "#c8ff3d" : "#f5f2eb"};vertical-align:top;${highlight ? "letter-spacing:0.06em;" : ""}">${value}</td>
    </tr>`;

  const htmlContent = `<!DOCTYPE html>
<html lang="es-AR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <meta name="color-scheme" content="dark light" />
  <meta name="supported-color-schemes" content="dark light" />
  <title>${escHTML(CONFIRMATION_SUBJECT)}</title>
</head>
<body style="margin:0;padding:0;background-color:#080604;color:#f5f2eb;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">
    ${safeCustomer}, tu turno para ${safeService} con ${safeBarber} el ${safeDate} a las ${safeHour} está confirmado. Código: ${safeCode}.
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:#080604;margin:0;padding:0;">
    <tr>
      <td align="center" style="padding:24px 12px 32px 12px;">
        <table role="presentation" width="580" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:580px;background-color:#14130e;border:1px solid #2c281c;border-radius:18px;overflow:hidden;">
          <tr>
            <td align="center" style="padding:28px 24px 16px 24px;background-color:#100c09;border-bottom:1px solid #252218;">
              ${logoUrl ? `<img src="${escHTML(logoUrl)}" width="92" height="92" alt="Santino’s Barbería" style="display:block;width:92px;height:92px;margin:0 auto 12px auto;border:0;border-radius:14px;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:700;color:#c8ff3d;background-color:#100c09;text-align:center;" />` : `<div style="font-family:Impact,'Arial Narrow',Arial,sans-serif;font-size:28px;letter-spacing:0.06em;color:#f5f2eb;margin-bottom:8px;">SANTINO<span style="color:#c8ff3d;">’S</span></div>`}
              <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;font-weight:700;letter-spacing:0.24em;text-transform:uppercase;color:#c8ff3d;">
                RESERVA CONFIRMADA
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 24px 8px 24px;">
              <h1 style="margin:0 0 10px 0;font-family:Impact,'Arial Narrow','Segoe UI',Arial,sans-serif;font-size:34px;line-height:1.12;font-weight:700;letter-spacing:0.02em;text-transform:uppercase;color:#f5f2eb;">
                ¡Tu turno está <span style="color:#c8ff3d;">confirmado!</span>
              </h1>
              <p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;color:#e8e5df;">
                ¡Hola, <strong style="color:#f5f2eb;">${safeCustomer}</strong>! Te esperamos en Santino’s. Tu próximo corte ya tiene fecha.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px 8px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:#1b1814;border:1px solid #302c20;border-radius:14px;">
                <tr>
                  <td style="padding:6px 18px 6px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">
                      ${row("Código de reserva", safeCode, true)}
                      ${row("Cliente", safeCustomer)}
                      ${row("Servicio", safeService)}
                      ${row("Barbero", safeBarber)}
                      ${row("Fecha", safeDate)}
                      ${row("Hora", safeHour)}
                      ${row("Duración", safeDuration)}
                      <tr>
                        <td style="padding:11px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:0.06em;text-transform:uppercase;color:#b8b2a6;vertical-align:top;">Dirección</td>
                        <td align="right" style="padding:11px 0 11px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;font-weight:600;color:#f5f2eb;vertical-align:top;">${safeAddr}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 24px 6px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
                <tr>
                  <td align="center" bgcolor="#c8ff3d" style="border-radius:12px;background-color:#c8ff3d;">
                    <a href="${escHTML(viewUrl)}" target="_blank" style="display:block;padding:14px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#141008;text-decoration:none;border-radius:12px;">
                      Consultar mi turno
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:10px 24px 8px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
                <tr>
                  <td width="50%" style="padding-right:5px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td align="center" style="border:1px solid #4e5633;border-radius:10px;background-color:#202316;">
                          <a href="${escHTML(cal.googleUrl)}" target="_blank" style="display:block;padding:11px 10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;font-weight:600;color:#eaffb2;text-decoration:none;border-radius:10px;">
                            Google Calendar
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td width="50%" style="padding-left:5px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td align="center" style="border:1px solid #4e5633;border-radius:10px;background-color:#202316;">
                          <a href="${escHTML(cal.appleUrl || cal.googleUrl)}" target="_blank" style="display:block;padding:11px 10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;font-weight:600;color:#eaffb2;text-decoration:none;border-radius:10px;">
                            Apple Calendar
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 24px 22px 24px;">
              <a href="${escHTML(MAPS_URL)}" target="_blank" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;font-weight:600;color:#c8ff3d;text-decoration:underline;">
                Cómo llegar · Google Maps (${safeAddr})
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:4px 24px 18px 24px;">
              <img src="${escHTML(editorialUrl)}" width="532" alt="Fotografía editorial de herramientas de barbería" style="display:block;width:100%;max-width:532px;height:auto;border:0;border-radius:12px;">
              <p style="margin:8px 0 0;font-family:Arial,sans-serif;font-size:12px;color:#b8b2a6;letter-spacing:0.08em;">ESTILO. PRECISIÓN. SANTINO’S.</p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px 24px 24px;border-top:1px solid #252218;background-color:#100c09;">
              <p style="margin:0 0 8px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.55;color:#d8d3c8;">
                Este correo es un comprobante de <strong style="color:#f5f2eb;">reserva de turno</strong>. Si necesitás reprogramar o hacer una consulta, escribinos por WhatsApp al <a href="https://wa.me/5493416806705" style="color:#c8ff3d;text-decoration:none;">+54 9 341 680-6705</a>.
              </p>
              <p style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;line-height:1.5;color:#a8a296;">
                Santino’s Barbería · ${safeAddr} · Santa Fe, Argentina
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    "SANTINO’S BARBERÍA",
    "¡Tu turno está confirmado!",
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
    `• Dirección: ${ADDRESS}`,
    "",
    `Consultar mi turno: ${viewUrl}`,
    `Cómo llegar (Google Maps): ${MAPS_URL}`,
    `Agregar a Google Calendar: ${cal.googleUrl}`,
    ...(cal.appleUrl ? [`Agregar a Apple Calendar: ${cal.appleUrl}`] : []),
    "",
    "Este correo es un comprobante de reserva de turno.",
    "Consultas o reprogramaciones: WhatsApp +54 9 341 680-6705.",
    `Santino’s Barbería · ${ADDRESS} · Santa Fe, Argentina`
  ];

  return {
    subject: CONFIRMATION_SUBJECT,
    htmlContent,
    textContent: textLines.join("\n")
  };
}

export const BREVO_IDEMPOTENCY_WINDOW_MS = 25 * 60 * 1000;
const BREVO_EMAILS_URL = "https://api.brevo.com/v3/smtp/emails";
const safeMsgId = (raw) => {
  const s = typeof raw === "string" ? raw : "";
  return /^[A-Za-z0-9_.@<>-]{1,160}$/.test(s) ? s : "";
};

export async function sendBrevoEmail(cfg, { toEmail, toName, subject, htmlContent, textContent, idempotencyKey, appointmentId }) {
  const payload = {
    sender: { name: cfg.senderName, email: cfg.senderEmail },
    to: [{ email: toEmail, name: toName || "Cliente" }],
    subject,
    htmlContent,
    textContent
  };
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
      return { ok: false, deduplicated: false, status: r.status, messageId: "", permanent: false, ambiguous: false, reason: `http_${r.status}` };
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

