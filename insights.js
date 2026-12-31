// All cards are deterministic, role-scoped, read-only views of live database data.
// IDs are allowlisted; the model never selects SQL, accesses credentials or calls mutations.
const money=n=>"$ "+Math.round(Number(n)||0).toLocaleString("es-AR");
const pct=(a,b)=>b?Math.round(a/b*100)+" %":"Sin base";
const ratio=(a,b)=>b?Math.round(a/b*100)/100:null;
const min=n=>n==null?"Sin datos":Math.floor(Math.round(n)/60)+" h "+Math.round(n)%60+" min";
const time=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
const list=(label,value)=>({label,value:String(value??"Sin datos")});
const card=(title,rows,note="")=>({title,rows:rows.map(r=>list(...r)),note});
const quant=(a,k)=>a.reduce((n,r)=>n+(Number(r[k])||0),0);
const sorted=(arr,k)=>[...arr].sort((a,b)=>b[k]-a[k]);
const normalize=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const days=["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];
const dateDay=d=>days[new Date(d+"T12:00Z").getUTCDay()];
const dateFmt=d=>d?d.split("-").reverse().join("/"):"Sin fecha";
const hours=(d)=>d.horasJornadasCerradas??0;
const first=(a)=>a[0]||null;
const none="Sin registros suficientes en este período.";
const serviceProfiles={
 corte:{style:"Clásico y prolijo; permite adaptar largo y degradé",upkeep:"Regular",length:"Corto o medio",beard:false},
 combo:{style:"Corte más barba; look completo y definido",upkeep:"Regular",length:"Corto o medio",beard:true},
 barba:{style:"Perfilado y delineado de barba sin corte de pelo",upkeep:"Regular",length:"Cualquier largo",beard:true},
 mechas:{style:"Iluminación y contraste más corte",upkeep:"Alto",length:"Según largo y estado del pelo",beard:false},
 taper:{style:"Degradé localizado en patillas y nuca; fácil de combinar",upkeep:"Regular",length:"Corto o medio",beard:false},
 mullet:{style:"Volumen atrás y textura; estética moderna",upkeep:"Regular",length:"Medio o largo",beard:false},
 crop:{style:"Flequillo corto con textura; práctico",upkeep:"Bajo",length:"Corto",beard:false},
 buzz:{style:"Muy corto con diseño; look marcado",upkeep:"Bajo",length:"Muy corto",beard:false}
};
function ownerCards(d){
 const m=d.resumen,team=d.equipo,rank=d.rankingServicios,extras=d.detalles||{},hist=d.historicoUltimas4Semanas,week=hist.slice(-2),prev=week[0],curr=week[1],next=d.proximosTurnosHoy,avail=d.opcionesReservaProximos7Dias,att=extras.asistencia||{},byService=extras.porServicio||[],revenue=sorted(byService,"cobrado"),peak=sorted(extras.porHora||[],"cantidad"),hoursTotal=(extras.asistencia?.minutosCerrados??quant(team,"horasJornadasCerradas")*60)/60,done=m.realizados,open=extras.jornadasAbiertas||0;
 return {
 'o-gross':card("Producción completada",[["Valor de servicios realizados",money(m.valorRealizado)],["Trabajos realizados",done],["Tiempo de servicios",min(m.minutosServicios)]],"Solo turnos marcados realizados; no equivale a dinero cobrado."),
 'o-cash':card("Caja registrada",[["Cobrado",money(m.cobrado)],["Valor realizado",money(m.valorRealizado)],["Proporción cobrada",pct(m.cobrado,m.valorRealizado)]],"No incluye ventas ni gastos externos a la agenda."),
 'o-debt':card("Saldos por cobrar",[["Pendiente de cobro",money(m.porCobrar)],["Trabajos con saldo",extras.cantidadConSaldo??0],["Cobrado",money(m.cobrado)]],"No incluye clientes o teléfonos en la respuesta."),
 'o-commission':card("Comisiones del equipo",[["Sobre servicios realizados",money(m.comisionGenerada)],["Sobre cobros registrados",money(m.comisionSobreCobros)],["Diferencia",money(m.comisionGenerada-m.comisionSobreCobros)]],"No equivale a comisión ya pagada."),
 'o-local':card("Parte del local",[["Cobrado",money(m.cobrado)],["Comisiones sobre cobros",money(m.comisionSobreCobros)],["Parte del local",money(m.parteLocal)]],"No es ganancia neta: faltan gastos, impuestos y otros egresos."),
 'o-ticket':card("Ticket promedio del local",[["Ticket realizado",done?money(m.ticketPromedio):"Sin datos"],["Ticket cobrado",done?money(m.cobrado/done):"Sin datos"],["Cantidad de realizados",done]],"Promedios por servicio realizado, no por cliente."),
 'o-compare':card("Comparación de semanas",[["Semana anterior",dateFmt(prev.desde)+" al "+dateFmt(prev.hasta)],["Realizados anteriores",prev.realizados],["Última semana cerrada",curr.realizados],["Cambio en realizados",prev.realizados?pct(curr.realizados-prev.realizados,prev.realizados):"Sin base"]],"Ventanas completas de siete días previos a hoy."),
 'o-team':card("Productividad por barbero",sorted(team,"realizados").map(t=>[t.barbero,t.realizados+" realizados · "+money(t.cobrado)+" cobrados"]).slice(0,10),team.length?"Hasta diez fichas, ordenadas por cantidad.":none),
 'o-popular':card("Servicios más elegidos",rank.filter(s=>s.cantidad>0).slice(0,8).map(s=>[s.servicio,s.cantidad+" realizados"]),done?"Ranking por cantidad de realizados.":none),
 'o-service-income':card("Cobros por servicio",revenue.filter(s=>s.cantidad>0).slice(0,8).map(s=>[s.servicio,money(s.cobrado)+" · "+s.cantidad+" realizados"]),done?"Importes efectivamente registrados como cobrados.":none),
 'o-cancel':card("Cancelaciones",[["Cancelados",m.cancelados],["Todos los registros",m.turnos],["Proporción",pct(m.cancelados,m.turnos)]],"Incluye estados de todos los turnos del período."),
 'o-noshow':card("Ausencias de clientes",[["No asistieron",m.ausentes],["Realizados",done],["Tasa sobre realizados y no asistidos",pct(m.ausentes,done+m.ausentes)]],"No confunde ausencias de clientes con francos del equipo."),
 'o-funnel':card("Embudo de reservas",[["Pendientes",m.pendientes],["Confirmados",m.confirmados],["Realizados",done],["Vencidos",m.vencidos],["Cancelados",m.cancelados]],"Estados actuales de registros del período."),
 'o-pending':card("Pendientes de hoy",next.filter(t=>t.estado==="pending").slice(0,10).map(t=>[t.hora,t.barbero+" · "+t.servicio]),"Solo próximos pendientes; validá la agenda antes de confirmar."),
 'o-availability':card("Disponibilidad próxima",avail.map(x=>[dateFmt(x.fecha)+" · "+dateDay(x.fecha),x.opcionesCorteClasico+" opciones de inicio"]),"Opciones de corte clásico; se pueden superponer entre sí."),
 'o-peak':card("Horarios con más demanda",peak.slice(0,6).map(x=>[time(x.hora),x.cantidad+" turnos realizados"]),peak.length?"Agrupado por hora de comienzo real registrada en agenda.":none),
 'o-shifts':card("Jornadas registradas",[["Horas cerradas",min(hoursTotal*60)],["Jornadas cerradas",att.cerradas??0],["Jornadas abiertas",open]],"No incluye jornada abierta en horas cerradas."),
 'o-utilization':card("Uso de tiempo de trabajo",[["Minutos de servicio",m.minutosServicios],["Minutos de jornadas cerradas",Math.round(hoursTotal*60)],["Relación",hoursTotal?pct(m.minutosServicios,hoursTotal*60):"Sin base"]],"Indicador aproximado: turnos realizados y jornadas cerradas pueden no coincidir."),
 'o-attendance':card("Incidencias del equipo",[["Ausencias marcadas",att.ausencias??0],["Francos",att.francos??0],["Jornadas abiertas",open]],"Registros laborales sin motivos privados."),
 'o-forecast':card("Escenario de demanda",[["Últimas 4 semanas",quant(hist,"realizados")+" realizados"],["Promedio por semana",Math.round(quant(hist,"realizados")/4)],["Rango histórico",Math.min(...hist.map(h=>h.realizados))+"–"+Math.max(...hist.map(h=>h.realizados))]],"Escenario basado en historial, no predicción garantizada. Los datos vacíos no prueban demanda cero.")
 };
}
function staffCards(d,p){
 const m=d.resumen,me=d.equipo[0]||{},e=d.detalles||{},hist=d.historicoUltimas4Semanas,cur=hist.at(-1),prev=hist.at(-2),next=d.proximosTurnosHoy,rank=d.rankingServicios,avail=d.opcionesReservaProximos7Dias,att=e.asistencia||{},goal=Number(p.target),validGoal=Number.isSafeInteger(goal)&&goal>=0&&goal<=100000000,earned=m.comisionSobreCobros,free=e.huecosHoy||[],days=e.turnosProximos||[];
 return {
 's-gross':card("Valor de tus trabajos",[["Servicios realizados",money(m.valorRealizado)],["Trabajos completados",m.realizados]],"Es valor de servicios, no tu remuneración."),
 's-earned':card("Tu comisión sobre cobros",[["Comisión sobre cobros",money(earned)],["Cobros de tus trabajos",money(m.cobrado)]],"No necesariamente liquidada o pagada."),
 's-accrued':card("Tu comisión generada",[["Comisión sobre realizados",money(m.comisionGenerada)],["Porcentaje actual de ficha",me.comisionActual==null?"Sin ficha":me.comisionActual+" %"]],"Se calcula con porcentaje histórico de cada turno."),
 's-gap':card("Comisión asociada a saldos",[["Diferencia generada/sobre cobros",money(m.comisionGenerada-earned)],["Saldo de servicios",money(m.porCobrar)]],"Diferencia orientativa, no saldo salarial."),
 's-ticket':card("Ticket promedio personal",[["Ticket por realizado",m.realizados?money(m.ticketPromedio):"Sin datos"],["Comisión media sobre cobros",m.realizados?money(earned/m.realizados):"Sin datos"]],"No incluye pagos ajenos a la agenda."),
 's-hourly':card("Rendimiento por hora",[["Horas de jornadas cerradas",min(hours(me)*60)],["Comisión por hora cerrada",hours(me)?money(earned/hours(me)):"Sin base"]],"No equivale a salario por hora."),
 's-done':card("Trabajos completados",[["Realizados",m.realizados],["Minutos de servicios",m.minutosServicios],["Confirmados",m.confirmados]],"Tu período elegido."),
 's-cancel':card("Tus cancelaciones",[["Cancelados",m.cancelados],["Proporción",pct(m.cancelados,m.turnos)],["Vencidos",m.vencidos]],"No distingue quién canceló."),
 's-noshow':card("Clientes que no asistieron",[["Ausentes",m.ausentes],["Tasa sobre realizados y ausentes",pct(m.ausentes,m.realizados+m.ausentes)]],"Tu agenda personal únicamente."),
 's-today':card("Tus próximos turnos de hoy",next.map(t=>[t.hora,t.servicio+" · "+(t.estado==="booked"?"Confirmado":"Pendiente")]),next.length?"Hora local de Rosario.": "No hay próximos turnos registrados para hoy."),
 's-week':card("Tus reservas próximas",days.map(t=>[dateFmt(t.fecha),t.confirmados+" confirmados · "+t.pendientes+" pendientes"]),"Próximos siete días, sin nombres ni teléfonos."),
 's-free':card("Tus opciones libres hoy",free.slice(0,20).map(t=>[t.servicio,t.horas.join(", ")||"Sin horarios"]),"Las horas son opciones de inicio por servicio; no están reservadas."),
 's-long':card("Turnos largos disponibles",free.filter(t=>t.min>=60).map(t=>[t.servicio,t.horas.join(", ")||"Sin horarios"]),"Incluye servicios de 60 minutos o más."),
 's-work':card("Tus horas registradas",[["Horas cerradas",min(hours(me)*60)],["Jornadas cerradas",att.cerradas??0]],"No incluye jornada sin salida."),
 's-open':card("Control de jornada pendiente",[["Jornadas abiertas",e.jornadasAbiertas??0],["Última entrada abierta",e.entradaAbierta?new Date(e.entradaAbierta).toLocaleString("es-AR",{timeZone:"America/Argentina/Buenos_Aires"}):"Ninguna"]],"No marca entrada ni salida automáticamente."),
 's-attendance':card("Tus ausencias y francos",[["Ausencias marcadas",att.ausencias??0],["Francos",att.francos??0]],"Sin motivos personales."),
 's-rank':card("Servicios que más realizás",rank.filter(x=>x.cantidad>0).map(x=>[x.servicio,x.cantidad]),m.realizados?"Ranking personal.":none),
 's-trend':card("Tu evolución semanal",[["Semana previa",prev.realizados+" realizados"],["Última semana cerrada",cur.realizados+" realizados"],["Comisión de última semana",money(cur.comisionSobreCobros)],["Variación trabajos",prev.realizados?pct(cur.realizados-prev.realizados,prev.realizados):"Sin base"]],"Semanas completas previas a hoy."),
 's-target':card("Meta personal de comisión",[["Meta del período",validGoal?money(goal):"Ingresá una meta"],["Registrada sobre cobros",money(earned)],["Faltante",validGoal?money(Math.max(0,goal-earned)):"Sin meta"],["Avance",validGoal&&goal?pct(earned,goal):"Sin base"]],"Es simulación personal, no una garantía ni obligación."),
 's-plan':card("Plan de jornada",[["Próximo turno",next[0]?next[0].hora+" · "+next[0].servicio:"Ninguno"],["Pendientes hoy",next.filter(t=>t.estado==="pending").length],["Opciones de corte clásico hoy",free.find(x=>x.id==="corte")?.horas.length??0],["Jornada abierta",e.jornadasAbiertas?"Sí":"No"]],"Tu agenda real; priorizá confirmar pendientes y dejar margen entre servicios.")
 };
}
function clientCards(d,p){
 const catalogue=d.servicios,profile=d.perfiles||{},sel=d.seleccion||catalogue[0],serviceId=sel.id,availability=d.disponibilidad,barberRows=d.alternativasBarbero||[],otherDays=d.alternativasFecha||[],budget=Number(p.budget),limit=Number(p.minutes),validBudget=Number.isSafeInteger(budget)&&budget>=0&&budget<=10000000,validLimit=Number.isSafeInteger(limit)&&limit>=1&&limit<=480;
 const serviceRows=a=>a.map(s=>[s.name,money(s.price)+" · "+s.min+" min"]);
 const chosenProfile=profile[serviceId]||{},byDay=availability.flatMap(x=>x.horarios.flatMap(b=>b.horas.map(h=>({fecha:x.fecha,barbero:b.barbero,hora:h}))));
 const range=(p.start||"00:00"),end=(p.end||"23:59"),inRange=byDay.filter(x=>x.hora>=range&&x.hora<=end),rows=a=>a.slice(0,12).map(x=>[dateFmt(x.fecha)+" · "+x.hora,x.barbero]);
 const length=p.length||"corto",style=p.style||"clasico",prefs={clasico:["corte","taper","combo"],moderno:["taper","mullet","crop"],practico:["crop","buzz","corte"],audaz:["buzz","mullet","mechas"]};
 const lens={corto:["corte","crop","buzz","taper"],medio:["corte","taper","mullet","combo"],largo:["mullet","mechas","corte"]};
 const cared=style==="practico"?["crop","buzz","corte"]:prefs[style]||prefs.clasico;
 const matched=catalogue.filter(s=>(lens[length]||lens.corto).includes(s.id)&&cared.includes(s.id));
 const compare=catalogue.find(s=>s.id===p.compare)||catalogue.find(s=>s.id!==serviceId);
 return {
 'c-style':card("Tu asesoría de estilo",serviceRows(matched.length?matched:catalogue.filter(s=>cared.includes(s.id))),"Selección orientativa según largo y estilo; el barbero confirma si es viable."),
 'c-budget':card("Cortes según presupuesto",validBudget?serviceRows(catalogue.filter(s=>s.price<=budget)):[["Presupuesto","Ingresá un importe"]],validBudget?"Límite de "+money(budget)+". Si no hay opciones, aumentá presupuesto.":""),
 'c-duration':card("Servicios según tiempo",validLimit?serviceRows(catalogue.filter(s=>s.min<=limit)):[["Tiempo","Ingresá minutos"]],validLimit?"Hasta "+limit+" minutos, sin contar traslados.":""),
 'c-selected':card("Servicio seleccionado",[[sel.name,money(sel.price)+" · "+sel.min+" min"],["Resultado esperado",chosenProfile.style||"Consultar al barbero"],["Mantenimiento",chosenProfile.upkeep||"Según corte"]],"Precio y duración de la carta actual."),
 'c-compare':card("Comparar dos servicios",[[sel.name,money(sel.price)+" · "+sel.min+" min"],[compare.name,money(compare.price)+" · "+compare.min+" min"],["Diferencia de precio",money(Math.abs(sel.price-compare.price))],["Diferencia de duración",Math.abs(sel.min-compare.min)+" min"]],"Elegí otro servicio para comparar."),
 'c-short':card("Cortes cortos y prácticos",serviceRows(catalogue.filter(s=>["crop","buzz","taper","corte"].includes(s.id))),"French crop, buzz, taper y clásicos admiten variaciones."),
 'c-medium':card("Textura y largo medio",serviceRows(catalogue.filter(s=>["mullet","taper","corte","mechas"].includes(s.id))),"Consultá la textura natural y el largo real con el barbero."),
 'c-beard':card("Opciones con barba",serviceRows(catalogue.filter(s=>profile[s.id]?.beard)),"Perfilado si solo querés barba, combo si querés corte también."),
 'c-lowcare':card("Opciones de bajo mantenimiento",serviceRows(catalogue.filter(s=>profile[s.id]?.upkeep==="Bajo")),"La frecuencia de retoque depende de tu crecimiento y preferencia."),
 'c-color':card("Mechas y color",serviceRows(catalogue.filter(s=>s.id==="mechas")),"Reservá el bloque completo; conversá antes sobre color previo, estado del cabello y posibles sensibilidades."),
 'c-first':card("Primer horario disponible",rows([...byDay].sort((a,b)=>(a.fecha+a.hora).localeCompare(b.fecha+b.hora)).slice(0,3)),"Opciones del servicio seleccionado, próximas tres fechas. Se confirman al reservar."),
 'c-time':card("Horarios según preferencia",rows(inRange),"Franja "+range+"–"+end+" en la selección actual. Cambiá fecha o servicio para buscar otras."),
 'c-other-barber':card("Alternativas con otros barberos",barberRows.flatMap(x=>x.horas.length?[[x.barbero,x.horas.slice(0,6).join(", ")]]:[]),"Mismo día y servicio; opciones reales del equipo activo."),
 'c-other-day':card("Alternativas en otros días",otherDays.map(x=>[dateFmt(x.fecha),x.opciones+" opciones de inicio"]),"Próximos siete días; no equivalen a turnos simultáneos."),
 'c-hours':card("Horarios de atención",d.horariosPublicos||[],"Según la configuración de cada ficha activa; no garantiza disponibilidad."),
 'c-location':card("Cómo encontrarnos",[["Dirección",d.direccion],["Ciudad","Rosario, Santa Fe"]],"Abrí el botón Ubicación de la web."),
 'c-book':card("Cómo reservar",[["1","Elegí el servicio"],["2","Seleccioná barbero, día y hora"],["3","Completá nombre, teléfono y correo"],["4","Confirmá en el local o pagá con Mercado Pago"]],"El pago online tiene un plazo de 8 minutos. En efectivo, el turno se confirma al reservar."),
 'c-change':card("Cambiar o cancelar un turno",[["Canal",d.whatsapp],["Qué hacer","Contactá al local para coordinar"],["Desde este asistente","No modifica reservas"]],"No envíes datos de tu turno en el chat de IA."),
 'c-before':card("Antes del corte",[["Traé referencias","Mostrá una foto del resultado que buscás"],["Explicá hábitos","Contá cómo peinás y cuánto mantenimiento preferís"],["Si elegís mechas","Avisá si tenés coloraciones anteriores"]],"Consejos generales; el barbero evalúa tu cabello."),
 'c-after':card("Cuidado después del corte",[["Mantenimiento","Pedí al barbero una rutina acorde a tu tipo de cabello"],["Peinado","Usá pequeñas cantidades de producto y adaptá según el resultado"],["Mechas","Consultá cómo preservar el color y cuidar el cabello"]],"No sustituye asesoría individual.")
 };
}
export const TOPICS={
 owner:["o-gross","o-cash","o-debt","o-commission","o-local","o-ticket","o-compare","o-team","o-popular","o-service-income","o-cancel","o-noshow","o-funnel","o-pending","o-availability","o-peak","o-shifts","o-utilization","o-attendance","o-forecast"],
 staff:["s-gross","s-earned","s-accrued","s-gap","s-ticket","s-hourly","s-done","s-cancel","s-noshow","s-today","s-week","s-free","s-long","s-work","s-open","s-attendance","s-rank","s-trend","s-target","s-plan"],
 client:["c-style","c-budget","c-duration","c-selected","c-compare","c-short","c-medium","c-beard","c-lowcare","c-color","c-first","c-time","c-other-barber","c-other-day","c-hours","c-location","c-book","c-change","c-before","c-after"]
};
export const serviceProfile=serviceProfiles;
export const canTopic=(site,topic)=>TOPICS[site]?.includes(topic);
export function insight(site,d,p){
 if(!canTopic(site,p.topic))return null;
 const all=site==="owner"?ownerCards(d):site==="staff"?staffCards(d,p):clientCards(d,p);
 return all[p.topic]||null;
}
