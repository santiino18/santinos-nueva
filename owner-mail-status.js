// Provider acceptance is NOT confirmation that a recipient received the email.
// Only allowlisted diagnostic categories/fields reach the authenticated owner.
export function ownerMailDelivery(mail){
  const validTime=v=>Number.isSafeInteger(v)&&v>0?v:null;
  const provider=mail?.provider==="google_apps_script"?"Google":mail?.provider==="brevo"?"Brevo":null;
  const next=validTime(mail?.next_retry),accepted=validTime(mail?.sent_at);
  let state="none",label="Sin correo registrado";
  if(mail?.has_recipient){
    switch(mail.state){
      case "sent": {
        const delivery={
          delivered:["delivered","Entregado al servidor del destinatario"],
          deferred:["deferred","Entrega demorada por el proveedor"],
          bounced:["failed","Rebotó: revisá la dirección con el cliente"],
          blocked:["failed","Bloqueado por el proveedor; requiere revisión"],
          invalid:["failed","Dirección rechazada; requiere revisión"],
          spam:["failed","Marcado como spam; no se reenviará automáticamente"],
          error:["failed","Error de entrega; requiere revisión"],
          unsubscribed:["failed","Destinatario bloqueado o dado de baja"],
          review:["held","Entrega sin confirmar; requiere revisión"]
        }[mail.delivery_state];
        if(delivery){[state,label]=delivery}
        else{state="accepted";label="Aceptado por proveedor (recepción no verificada)"}
        break;
      }
      case "idle":
        state="waiting";label="Esperando confirmación del turno";break;
      case "queued":
        if(mail.last_error==="config_pendiente"||mail.last_error==="proveedor_original_pendiente"){
          state="configuration";label="Correo pendiente de configuración";
        }else if(next){
          state="queued";label="Correo en cola";
        }else{
          state="held";label="Correo en espera de revisión";
        }
        break;
      case "sending":
        state="sending";label="Envío en proceso";break;
      case "failed":
        state=next?"retry":"failed";label=next?"Envío fallido, se reintentará":"Envío fallido";break;
      case "permanent_error":
        state="failed";label="Envío no realizado";break;
      case "ambiguous":
        state="ambiguous";label="Aceptación incierta, verificando sin duplicar";break;
      case "ambiguous_halted":
        state="ambiguous";label="Aceptación incierta, requiere revisión";break;
      default:
        state="held";label="Estado de correo no confirmado";
    }
  }
  return {state,label,delivery_checked_at:validTime(mail?.delivery_checked_at),delivery_event_at:validTime(mail?.delivery_event_at),contact_email:mail?.has_recipient?mail.recipient:null,provider:state==="none"?null:provider,accepted_at:mail?.state==="sent"?accepted:null,next_retry_at:["queued","retry","ambiguous","configuration"].includes(state)?next:null};
}

export function ownerMailPage(html){
  const anchor='const mail=t.email_sent?\'<span class="mp-row-badge" data-state="paid">Correo enviado</span>\':"";';
  if(!html.includes(anchor))throw Error("owner mail status UI anchor missing");
  // Insert a private, date-independent warning panel using the existing dashboard data.
  const panelAnchor='<p id="app-message" class="msg" role="status" aria-live="polite" tabindex="-1" hidden></p>';
  const renderAnchor=' const alerts=isOwner?(data.mpAlerts||[]):[];';
  if(!html.includes(panelAnchor)||!html.includes(renderAnchor))throw Error("owner mail alerts anchor missing");
  html=html.replace(panelAnchor,panelAnchor+'<section id="mail-alerts" class="mp-panel-alert" hidden aria-label="Incidencias de correo"></section>')
    .replace(renderAnchor,` const mailAlerts=isOwner?(data.mailAlerts||[]):[];
 show("mail-alerts",mailAlerts.length>0);renderHTML("mail-alerts",mailAlerts.length?'<h3>Correos · revisar</h3><p>Estos turnos requieren revisar la entrega. No se reenviarán automáticamente para evitar duplicados.</p>'+mailAlerts.map(t=>'<article><strong>'+E(t.service_name)+' · '+E(daysLabel(t.day))+' · '+time(t.start)+' hs</strong><p>'+E(t.mail_delivery.label)+'</p><p class="muted">'+E(t.mail_delivery.contact_email||"")+'</p></article>').join(""):"");
`+renderAnchor);
  return html.replace(anchor,`const mailInfo=isOwner?t.mail_delivery:null;
   const mailTime=v=>v?new Intl.DateTimeFormat("es-AR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Argentina/Buenos_Aires"}).format(new Date(v)):"";
   const mail=mailInfo?'<p class="notice" style="overflow-wrap:anywhere"><strong>Correo:</strong> '+E(mailInfo.label)+(mailInfo.provider?' · '+E(mailInfo.provider):'')+(mailInfo.contact_email?'<br><span class="muted">Dirección: '+E(mailInfo.contact_email)+'</span>':'')+(mailInfo.accepted_at?'<br><span class="muted">Aceptación: '+E(mailTime(mailInfo.accepted_at))+'</span>':'')+(mailInfo.delivery_event_at?'<br><span class="muted">Evento de entrega: '+E(mailTime(mailInfo.delivery_event_at))+'</span>':'')+(mailInfo.next_retry_at?'<br><span class="muted">Próximo intento: '+E(mailTime(mailInfo.next_retry_at))+'</span>':'')+'</p>':t.email_sent?'<span class="mp-row-badge" data-state="paid">Envío aceptado</span>':"";`);
}
