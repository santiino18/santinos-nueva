# Agenda, pagos y correo: protección ante concurrencia

## Cambios
- La reserva sigue usando la misma transacción SQLite y validación de intervalos; solicitud repetida conserva su identificador. Se suma un índice parcial no destructivo para localizar reservas pendientes vencidas.
- Las creaciones de pago se admiten hasta ocho simultáneas en una instancia de agenda. La siguiente recibe HTTP 503/Retry-After: 2 **antes de crear otra reserva**; usar el mismo request_id al reintentar. Es un límite conservador de protección, no un máximo medido de capacidad de Cloudflare/Mercado Pago.
- Una creación queda marcada en almacenamiento y con alarma antes del primer POST al proveedor. Las repeticiones simultáneas no crean otra orden. Tras reinicio, un intento incierto sigue el protocolo de reconciliación/idempotencia; no se libera el horario solo porque un reintento dio error. Una respuesta tardía no pisa un estado ya confirmado por webhook.
- Los sondeos de estado/consulta de turno y alarmas comparten un chequeo activo por reserva; mientras verifica, otra consulta entrega el último estado comprobado. Los webhooks firmados y la cancelación mantienen sus reglas.
- El correo pasa a una cola persistente que despierta de inmediato al confirmar, sin esperar 20 segundos artificialmente, ni bloquear respuesta de agenda/pago. Hasta tres trabajos de correo simultáneos. Si quedan filas pendientes, alarma durable o un nuevo despertar continúa la cola. La idempotencia y ventana de reconciliación existentes se mantienen; correo ambiguo no se trata como enviado. Los turnos de prueba no envían correo.
- Si falta Brevo, las filas quedan pendientes y el siguiente intento tiene espera de cinco minutos, en vez de reiniciar por cada consulta; filas obsoletas no generan alarmas continuamente.
- La confirmación de proveedor no prueba recepción en bandeja: spam, latencia o caídas de Brevo pueden retrasar o impedir entrega. Meta operativa <=20s en condiciones normales, sin garantía de un externo.

## Validación reproducible local
```sh
node --test tests/flow.test.mjs tests/reviews.test.mjs
```
Fixtures SQLite y proveedores completamente simulados; no requiere secretos reales.
- 100 solicitudes simultáneas sobre un mismo horario y dos barberos: 2 aceptadas, 98 conflictos controlados, sin doble turno.
- 8 pagos simultáneos; noveno recibe 503 sin reservar, y el reintento posterior funciona.
- Duplicación de solicitud y sondeo durante proveedor lento: un solo POST y un GET respectivamente.
- 18 confirmaciones independientes con Brevo simulado a 100 ms: respuestas de reserva sin esperar correo; todos los correos enviados una sola vez en menos de 1 segundo y máximo 3 simultáneos.
- Configuración faltante y correo obsoleto: la cola retrocede y no deja alarma repetitiva.
- Se conservan todas las regresiones de pagos, reservas, correo y reseñas.

Estas son medidas locales, **no una prueba de carga contra producción**. No se simulan límites de red, cuota diaria, conexiones Cloudflare ni latencia real MP/Brevo. No desplegar carga sintética contra datos reales; verificar con entorno de pruebas aislado. No se realizó ningún pago, reserva ni envío real.
