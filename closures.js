// Calendario comercial de Santino's: feriados nacionales de Argentina y fechas
// especiales confirmadas por el dueño. Fechas ISO civiles de Rosario; sin dependencia
// externa al reservar. Las fechas turísticas/traslados excepcionales se incorporan
// solo cuando la Autoridad de Aplicación los publica oficialmente.
//
// Fuentes:
// Ley 27.399 arts. 1, 6, 7: https://www.argentina.gob.ar/normativa/nacional/ley-27399-281835/texto
// Decreto 614/2025 (traslados sábado/domingo, requieren decisión oficial):
// https://www.argentina.gob.ar/normativa/nacional/416911/texto
// Res. 164/2025: https://www.argentina.gob.ar/normativa/nacional/resoluci%C3%B3n-164-2025-421799/texto
// DNU 1103/2026: https://www.argentina.gob.ar/normativa/nacional/norma-430580/texto
const DAY_MS=86400000;
export const DEFAULT_AFTER_POLICY="all"; // decisión del dueño: todos, un día calendario adicional
const FIXED=[
  ["01-01","Año Nuevo",true],
  ["03-24","Día de la Memoria por la Verdad y la Justicia"],
  ["04-02","Día de los Veteranos y Caídos en Malvinas"],
  ["05-01","Día del Trabajo"],
  ["05-25","Revolución de Mayo"],
  ["06-20","Día de la Bandera"],
  ["07-09","Día de la Independencia"],
  ["12-08","Inmaculada Concepción de María"],
  ["12-25","Navidad",true]
];
const TRANSFERABLE=[
  ["06-17","Paso a la Inmortalidad de Güemes"],
  ["08-17","Paso a la Inmortalidad de San Martín"],
  ["10-12","Respeto a la Diversidad Cultural"],
  ["11-20","Día de la Soberanía Nacional"]
];
// Los traslados de fines de semana NO se adivinan. Agregar aquí solo resolución oficial
// de la fecha concreta. En ausencia de resolución se mantiene la fecha legal del feriado.
const PUBLISHED_WEEKEND_TRANSFERS=Object.freeze({});
const PUBLISHED_EXTRA=Object.freeze({
  2026:[
    ["03-23","Día no laborable con fines turísticos"],
    ["07-10","Día no laborable con fines turísticos"],
    ["12-07","Día no laborable con fines turísticos"],
    ["11-09","Feriado nacional extraordinario por la visita papal"]
  ]
  // 2027: no se verificaron fechas turísticas publicadas al 29/12/2026.
});
const SPECIAL=[
  ["01-06","Reyes"],
  ["12-24","Nochebuena"],
  ["12-31","Fin de año"]
];
const iso=d=>d.toISOString().slice(0,10);
const date=d=>new Date(d+"T12:00:00Z");
const valid=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(date(d).getTime())&&iso(date(d))===d;
const shift=(d,n)=>iso(new Date(date(d).getTime()+DAY_MS*n));
const dow=d=>date(d).getUTCDay();
const ymd=(y,m,d)=>y+"-"+String(m).padStart(2,"0")+"-"+String(d).padStart(2,"0");

// Algoritmo gregoriano de Meeus/Jones/Butcher. Mantener fechas civiles: UTC
// al mediodía evita que DST o la zona del servidor cambien un día del calendario.
export function easterSunday(year){
  if(!Number.isInteger(year)||year<1583||year>9999)return null;
  const floor=Math.floor,a=year%19,b=floor(year/100),c=year%100,d=floor(b/4),e=b%4,f=floor((b+8)/25),g=floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=floor((a+11*h+22*l)/451);
  const z=h+l-7*m+114;
  return ymd(year,floor(z/31),z%31+1);
}
function observed(day){
  const explicit=PUBLISHED_WEEKEND_TRANSFERS[day];if(explicit)return explicit;
  const weekday=dow(day);
  if(weekday===2||weekday===3)return shift(day,1-weekday);
  if(weekday===4||weekday===5)return shift(day,8-weekday);
  return day;
}
function baseDates(year){
  const list=[];
  const add=(day,reason,special=false)=>list.push({day,reason,special});
  for(const [suffix,reason,special] of FIXED)add(year+"-"+suffix,reason,special===true);
  for(const [suffix,reason] of TRANSFERABLE)add(observed(year+"-"+suffix),reason);
  for(const [suffix,reason] of SPECIAL)add(year+"-"+suffix,reason,true);
  for(const [suffix,reason] of PUBLISHED_EXTRA[year]||[])add(year+"-"+suffix,reason);
  const easter=easterSunday(year);
  if(easter){
    add(shift(easter,-48),"Lunes de Carnaval");
    add(shift(easter,-47),"Martes de Carnaval");
    add(shift(easter,-3),"Jueves Santo",true);
    add(shift(easter,-2),"Viernes Santo",true);
    add(easter,"Domingo de Pascua",true);
  }
  return list;
}
const cache=new Map();
function closuresForYear(year,policy=DEFAULT_AFTER_POLICY){
  const key=year+":"+policy;if(cache.has(key))return cache.get(key);
  const map=new Map();
  const add=(day,reason)=>{
    if(Number(day.slice(0,4))!==year)return;
    if(!map.has(day))map.set(day,new Set());
    map.get(day).add(reason);
  };
  // Incluir el año anterior por el cierre del día siguiente al 31/12.
  for(const baseYear of [year-1,year]){
    if(baseYear<1583)continue;
    for(const b of baseDates(baseYear)){
      add(b.day,b.reason);
      if(policy==="all"||policy==="special"&&b.special)add(shift(b.day,1),"Día posterior a "+b.reason);
    }
  }
  const resolved=new Map([...map].map(([day,reasons])=>[day,[...reasons].join(" · ")]));
  // Pequeño cache acotado; no acumula años arbitrarios enviados al API.
  if(cache.size>=8)cache.delete(cache.keys().next().value);
  cache.set(key,resolved);return resolved;
}
export function closureReason(day,policy=DEFAULT_AFTER_POLICY){
  if(!valid(day))return "";
  const year=Number(day.slice(0,4));
  if(year<1583||year>9998)return "";
  return closuresForYear(year,policy).get(day)||"";
}
export function closuresBetween(from,to,policy=DEFAULT_AFTER_POLICY){
  if(!valid(from)||!valid(to)||from>to)return [];
  const distance=Math.round((date(to)-date(from))/DAY_MS);
  if(distance>366)return []; // rango acotado; el API público usa 60 días
  const result=[];
  for(let i=0;i<=distance;i++){
    const day=shift(from,i),reason=closureReason(day,policy);
    if(reason)result.push({day,reason});
  }
  return result;
}
