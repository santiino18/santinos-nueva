// Provider acceptance is NOT confirmation that a recipient received the email.
// Only allowlisted diagnostic categories/fields reach the authenticated owner.
export function ownerMailDelivery(mail){
  const validTime=v=>Number.isSafeInteger(v)&&v>0?v:null;
  const provider=mail?.provider==="google_apps_script"?"Google":mail?.provider==="brevo"?"Brevo":null;
  const next=validTime(mail?.next_retry),accepted=validTime(mail?.sent_at);
  let state="none",label="Sin correo registrado";
  if(mail?.has_recipient){
    switch(mail.state){
      case "sent":
        state="accepted";label="Aceptado por proveedor (recepción no verificada)";break;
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
  return {state,label,contact_email:mail?.has_recipient?mail.recipient:null,provider:state==="none"?null:provider,accepted_at:state==="accepted"?accepted:null,next_retry_at:["queued","retry","ambiguous","configuration"].includes(state)?next:null};
}

export function ownerMailPage(html){
  const anchor='const mail=t.email_sent?\'<span class="mp-row-badge" data-state="paid">Correo enviado</span>\':"";';
  if(!html.includes(anchor))throw Error("owner mail status UI anchor missing");
  return html.replace(anchor,`const mailInfo=isOwner?t.mail_delivery:null;
   const mailTime=v=>v?new Intl.DateTimeFormat("es-AR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Argentina/Buenos_Aires"}).format(new Date(v)):"";
   const mail=mailInfo?'<p class="notice" style="overflow-wrap:anywhere"><strong>Correo:</strong> '+E(mailInfo.label)+(mailInfo.provider?' · '+E(mailInfo.provider):'')+(mailInfo.contact_email?'<br><span class="muted">Dirección: '+E(mailInfo.contact_email)+'</span>':'')+(mailInfo.accepted_at?'<br><span class="muted">Aceptación: '+E(mailTime(mailInfo.accepted_at))+'</span>':'')+(mailInfo.next_retry_at?'<br><span class="muted">Próximo intento: '+E(mailTime(mailInfo.next_retry_at))+'</span>':'')+'</p>':t.email_sent?'<span class="mp-row-badge" data-state="paid">Envío aceptado</span>':"";`);
}
