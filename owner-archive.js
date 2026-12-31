// A terminal order alone is not proof that no money moved. Require an
// explicit zero amount and no active, captured or disputed payment attempt.
export function verifiedUnpaidOrder(order,amountCents){
  return ["failed","canceled","expired"].includes(order?.status)&&amountCents(order.total_paid_amount)===0&&Array.isArray(order.transactions?.payments)&&order.transactions.payments.every(p=>["failed","rejected","canceled","cancelled","expired"].includes(String(p?.status||""))&&(!("total_paid_amount" in p)||amountCents(p.total_paid_amount)===0));
}
// Archive only unpaid terminal visits. Financial records and historical metrics
// are never deleted. Unknown/ambiguous provider outcomes remain visible.
export function archiveBlock(t,m){
  if(!t)return "Turno no disponible.";
  if(!["expired","cancelled"].includes(t.status))return "Solo se pueden archivar turnos vencidos o cancelados.";
  if(t.paid>0)return "Este turno registra un cobro. Revisá el pago antes de archivarlo.";
  if(!m)return "";
  if(m.review||m.captured>0||!["cancelled","failed","expired"].includes(m.state))return "El pago todavía requiere revisión. Usá Verificar pago antes de archivar.";
  const rejected=m.state==="failed"&&!m.order_id&&m.provider_status==="rejected";
  const terminal=m.order_id&&m.archive_verified_unpaid===1&&["failed","canceled","expired"].includes(m.provider_status);
  if(!rejected&&!terminal)return "Mercado Pago aún no confirmó un estado final sin cobro. Verificá el pago antes de archivar.";
  return "";
}

// Scope the small UI patch to the owner page only; do not duplicate the
// embedded brand images or alter the barber page.
export function ownerArchivePage(html){
  const swap=(a,b)=>{if(!html.includes(a))throw Error("owner archive UI anchor missing");html=html.replace(a,b)};
  swap('<p id="app-message" class="msg" hidden>','<p id="app-message" class="msg" role="status" aria-live="polite" tabindex="-1" hidden>');
  swap('<p class="muted" id="turn-count">','<label id="archive-view-wrap" style="display:flex;align-items:center;gap:10px;min-height:44px;margin:8px 0" hidden><input type="checkbox" id="archive-view" style="width:22px;height:22px;flex-shrink:0"><span>Mostrar solo turnos archivados</span></label><p class="muted" id="turn-count">');
  swap('show("filter-wrap",isOwner);','show("filter-wrap",isOwner);show("archive-view-wrap",isOwner);$("archive-view").checked=false;');
  swap('const shown=turns.filter(t=>(!state||t.status===state)', 'const shown=turns.filter(t=>(!isOwner||Boolean(t.archived_at)===$("archive-view").checked)&&(!state||t.status===state)');
  swap('$("turn-count").textContent=shown.length+" de "+turns.length+" turnos en el período";','$("turn-count").textContent=shown.length+" de "+turns.filter(t=>!isOwner||Boolean(t.archived_at)===$("archive-view").checked).length+" turnos "+($("archive-view").checked?"archivados ":"")+"en el período";');
  swap('const check=isOwner&&t.mp_order?', 'const check=isOwner&&t.mp_state?');
  swap('if(t.status==="pending"&&locked)return check;', `if(isOwner&&["expired","cancelled"].includes(t.status)){
    const archive=t.archived_at?'<button type="button" class="btn small" data-archive="restore" data-id="'+E(t.id)+'" data-version="'+t.version+'">Restaurar</button>':t.archive_block?'<p class="notice" role="status">'+E(t.archive_block)+'</p>':'<button type="button" class="btn small danger" data-archive="archive" data-id="'+E(t.id)+'" data-version="'+t.version+'">Archivar turno</button>';
    return check+archive;
   }
   if(t.status==="pending"&&locked)return check;`);
  swap('(t.order_id?\'<p class="muted">Order: \'+E(t.order_id)+\'</p><button type="button" class="btn small shine" data-mp-check="\'+E(t.id)+\'">Verificar pago</button>\':"")', '(t.order_id?\'<p class="muted">Order: \'+E(t.order_id)+\'</p>\':\'<p class="muted">Orden sin localizar; buscar por referencia interna.</p>\')+\'<button type="button" class="btn small shine" data-mp-check="\'+E(t.id)+\'">Verificar pago</button>\'');
  swap('try{await api(path,p);if(target)note(target,"");note("app-message","Cambios guardados y sincronizados.","good");', 'try{const result=await api(path,p);if(target)note(target,"");note("app-message",result.message||"Cambios guardados y sincronizados.","good");');
  swap('await mutate("/api/mp/check",{id:b.dataset.mpCheck})','await mutate("/api/mp/check",{id:b.dataset.mpCheck});$("app-message").focus()');
  swap('await mutate("/api/mp/check",{id:check.dataset.mpCheck});return','await mutate("/api/mp/check",{id:check.dataset.mpCheck});$("app-message").focus();return');
  swap('$("turn-status").onchange=render;', '$("turn-status").onchange=render;$("archive-view").onchange=render;');
  swap('$("turn-list").onclick=async e=>{const check=', `$("turn-list").onclick=async e=>{const archive=e.target.closest("[data-archive]");if(isOwner&&archive&&!busy){if(archive.dataset.archive==="archive"&&!confirm("¿Archivar este turno de la agenda? Se conservará el registro y podrás restaurarlo."))return;await mutate("/api/appointment",{id:archive.dataset.id,version:Number(archive.dataset.version),action:archive.dataset.archive});$("app-message").focus();return}const check=`);
  // Keep terminal online orders out of the operational agenda, without
  // deleting financial history or suppressing reconciliation alerts.
  swap('<p class="muted" id="turn-count">', '<details id="payment-history" class="card" hidden><summary id="payment-history-title">Historial de pagos para revisar</summary><p class="muted">Registros cancelados o vencidos. Se conservan para verificar cobros; no ocupan la agenda.</p><div id="payment-history-list" class="stack"></div></details><p class="muted" id="turn-count">');
  swap('turns.filter(t=>!isOwner||Boolean(t.archived_at)===$("archive-view").checked).length', 'turns.filter(t=>!isPaymentHistory(t)&&(!isOwner||Boolean(t.archived_at)===$("archive-view").checked)).length');
  swap('const shown=turns.filter(t=>', `const isPaymentHistory=t=>isOwner&&!t.archived_at&&!!t.mp_state&&["expired","cancelled"].includes(t.status);
 const paymentHistory=isOwner&&!$("archive-view").checked?turns.filter(isPaymentHistory):[];
 show("payment-history",paymentHistory.length>0);
 $("payment-history-title").textContent="Historial de pagos para revisar ("+paymentHistory.length+")";
 renderHTML("payment-history-list",paymentHistory.map(t=>'<article class="slot"><div><p class="muted">'+E(t.day.split("-").reverse().join("/"))+' · '+time(t.start)+' hs</p><h3>'+E(t.service_name)+'</h3><p class="muted">'+E(t.code||"")+' · '+E(t.status==="expired"?"Vencido":"Cancelado")+'</p><button type="button" class="btn small" data-history-mp-check="'+E(t.id)+'">Verificar pago</button></div></article>').join(""));
 const shown=turns.filter(t=>!isPaymentHistory(t)&&`);
  swap('$("turn-list").onclick=async e=>', `$("payment-history-list").onclick=async e=>{const b=e.target.closest("[data-history-mp-check]");if(isOwner&&b&&!busy){await mutate("/api/mp/check",{id:b.dataset.historyMpCheck});$("app-message").focus()}};
 $("turn-list").onclick=async e=>`);
  return html;
}
