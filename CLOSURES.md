# Calendario de cierres de Santino’s

Política solicitada: cerrar todas las fechas feriadas nacionales de la Argentina, los días no laborables generales con fines turísticos publicados, Jueves Santo, y las festividades especiales Nochebuena (24/12), fin de año (31/12), Reyes (6/1) y Domingo de Pascua. Cerrar también **exactamente un día calendario posterior por cada fecha base**. No encadenar cierres generados; los resultados pueden superponerse sin duplicar fechas. Los descansos semanales, ausencias y horarios particulares de los barberos siguen funcionando como antes.

La decisión se configura en `closures.js` mediante `DEFAULT_AFTER_POLICY="all"`. Se contempla alternativamente `special` (solo fiestas especiales y sus días posteriores) si en el futuro el dueño decide cambiarla. No requiere variables secretas ni migración de almacenamiento.

## Fuentes oficiales y mantenimiento
- [Ley 27.399, artículos 1, 6 y 7](https://www.argentina.gob.ar/normativa/nacional/ley-27399-281835/texto): feriados nacionales inamovibles, trasladables, Carnaval y Semana Santa.
- [Decreto 614/2025](https://www.argentina.gob.ar/normativa/nacional/416911/texto): traslado opcional de un feriado trasladable en sábado/domingo por decisión de la Autoridad de Aplicación. No se adivinan días nuevos; agregar resolución concreta en `PUBLISHED_WEEKEND_TRANSFERS` y fecha observada publicada.
- [Resolución 164/2025](https://www.argentina.gob.ar/normativa/nacional/resoluci%C3%B3n-164-2025-421799/texto): días turísticos 2026, 23/3, 10/7 y 7/12.
- [DNU 1103/2026](https://www.argentina.gob.ar/normativa/nacional/norma-430580/texto): feriado nacional extraordinario 9/11/2026.
- [Calendario oficial](https://www.argentina.gob.ar/feriados).

No se verificaron días turísticos para 2027 todavía; no se inventan. Los traslados habituales martes/miércoles → lunes anterior y jueves/viernes → lunes siguiente se calculan por ley. Un feriado trasladable de sábado/domingo se mantiene en su fecha legal hasta verificar una decisión oficial. Revisar periódicamente el calendario oficial y añadir nuevos días en `PUBLISHED_EXTRA`. Las festividades religiosas no laborables específicas de una comunidad y los feriados exclusivamente de otra provincia no se consideran cierres generales del negocio; pueden añadirse si el dueño los indica. Pascua se calcula por año en calendario gregoriano.

## Integración
- `GET /api/public` conserva campos existentes y agrega `closures: [{day:"YYYY-MM-DD",reason:"..."}]`, incluido hoy hasta día +60 en zona de Rosario.
- `GET /api/slots` en fecha cerrada responde HTTP 200, `slots:[]`, `closure:"..."` y `counts:{}` para elección "any". En otros días conserva respuesta existente.
- `POST /api/request`, `POST /api/book` (dueño o barberos), y `POST /api/mp/start`: rechazo HTTP 409 con razón de cierre antes de crear turnos, bloquear horarios o llamar al proveedor. La verificación central dentro de slots/creación aplica también a asignación automática. El backend actual no expone una operación de reasignación/reprogramación de fecha/hora; no se introduce ninguna.
- El panel del dueño muestra el motivo al elegir un día cerrado; los barberos reciben el mismo bloqueo del API. No es necesaria nueva autenticación o un cambio de URL.
- **Turnos existentes intactos**: obtenerlos, consultar/pagar, recuperar con request_id, confirmar pendientes, marcar realizados/ausentes o registrar cobro conserva el funcionamiento. No se escribe ni cancela una reserva por aparecer una fecha cerrada. Si ya venció un turno de fecha cerrada y luego entra pago demorado, no se crea una nueva reserva: el pago sigue a revisión existente para que el dueño resuelva sin liberar fondos indebidamente.

## Verificación
```sh
node --test tests/closures.test.mjs tests/flow.test.mjs tests/reviews.test.mjs
```
Pruebas con SQLite y proveedores simulados: no realizan cobros, reservas ni correos reales. El nuevo calendario y los tests no publican nada; el cliente se actualiza de forma separada para marcar sus fechas con la respuesta del backend.
