import assert from "node:assert/strict";
import {test} from "node:test";
import {closureReason,closuresBetween,easterSunday,DEFAULT_AFTER_POLICY} from "../closures.js";
const closed=day=>assert(closureReason(day),day+" debería cerrar");
const open=day=>assert.equal(closureReason(day),"",day+" no es un cierre extraordinario");

test("Año nuevo, Reyes, Navidad y fin de año; fecha posterior solo una vez",()=>{
 assert.equal(DEFAULT_AFTER_POLICY,"all");
 for(const d of ["2026-12-24","2026-12-25","2026-12-26","2026-12-31","2027-01-01","2027-01-02","2027-01-06","2027-01-07"])closed(d);
 for(const d of ["2026-12-27","2027-01-03","2027-01-08"])open(d);
});
test("Pascua y Carnaval calculados por año; Semana Santa y posterior",()=>{
 assert.equal(easterSunday(2026),"2026-04-05");assert.equal(easterSunday(2027),"2027-03-28");assert.equal(easterSunday(2028),"2028-04-16");
 for(const d of ["2027-02-08","2027-02-09","2027-02-10","2027-03-25","2027-03-26","2027-03-27","2027-03-28","2027-03-29"])closed(d);
 open("2027-02-11");open("2027-03-31");
});
test("Traslados por art. 6: martes/miércoles hacia lunes anterior; jueves/viernes hacia lunes siguiente",()=>{
 assert.match(closureReason("2026-06-15"),/Güemes/);closed("2026-06-16");open("2026-06-17");
 assert.match(closureReason("2027-06-21"),/Güemes/);closed("2027-06-22");open("2027-06-23");
 assert.match(closureReason("2027-08-16"),/San Martín/);closed("2027-08-17");open("2027-08-18");
 assert.match(closureReason("2027-10-11"),/Diversidad Cultural/);closed("2027-10-12");open("2027-10-13");
 assert.match(closureReason("2026-11-23"),/Soberanía/);closed("2026-11-24");open("2026-11-20");
});
test("Turísticos confirmados y extraordinario oficial; no inventar puentes 2027 ni traslado sábado/domingo",()=>{
 for(const d of ["2026-03-23","2026-07-10","2026-07-11","2026-12-07","2026-12-09","2026-11-09","2026-11-10"])closed(d);
 // 20/11/2027 cae sábado; si no hay resolución nueva, mantiene fecha legal.
 assert.match(closureReason("2027-11-20"),/Soberanía/);closed("2027-11-21");open("2027-11-22");
 open("2027-07-12"); // posterior al día siguiente del 9/7
});
test("Horizonte determinista, inclusivo, sin duplicados, zona de servidor independiente",()=>{
 const result=closuresBetween("2026-12-29","2027-02-27");
 assert.deepEqual(result.map(x=>x.day),["2026-12-31","2027-01-01","2027-01-02","2027-01-06","2027-01-07","2027-02-08","2027-02-09","2027-02-10"]);
 assert(result.every(x=>typeof x.reason==="string"&&x.reason.length>0));
 assert.equal(closureReason("2026-02-30"),"");assert.deepEqual(closuresBetween("2027-02-01","2026-01-01"),[]);
 assert.deepEqual(closuresBetween("1900-01-01","2100-12-31"),[]);
 // La parametrización está disponible si el dueño cambia de criterio.
 assert.equal(closureReason("2027-02-10","special"),"");assert(closureReason("2027-01-02","special"));
});
