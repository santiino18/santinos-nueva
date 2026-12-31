# Entrega de confirmaciones de turno

La confirmación del turno se pone en cola al reservar, tanto en efectivo como al confirmar un pago online. No se confunde la aceptación del proveedor con la llegada a la bandeja de entrada.

## Controles de entrega

1. Correo obligatorio en la reserva pública.
2. Validación conservadora de formato.
3. Rechazo de caracteres de control e inyección de cabeceras.
4. Se conservan direcciones con alias y dominios punycode.
5. No se corrigen direcciones sin permiso.
6. Un identificador de solicitud evita reservas repetidas.
7. No se permite reutilizarlo con otro correo.
8. Cola persistente por turno.
9. Reintentos automáticos para fallos recuperables.
10. Respeto de límites y Retry-After del proveedor.
11. Ventana conservadora de idempotencia de Brevo.
12. No se cambia de proveedor ante un envío incierto.
13. Recuperación acotada de pendientes recientes nunca intentados.
14. Exclusión de turnos de prueba en recuperación.
15. Registro separado de aceptación y entrega.
16. Consulta de eventos de Brevo por identificador y destinatario.
17. Consultas de estado con espera máxima y sin redirecciones.
18. Consultas espaciadas y limitadas en paralelo.
19. Alertas privadas al dueño ante errores o estados inciertos.
20. Diagnóstico por turno sin exponer correos a otros clientes o barberos.

Parte de estos controles ya existía; se conserva y amplía. Gmail/Apps Script no proporciona los eventos de entrega de Brevo. Un evento delivered significa aceptación por el servidor receptor, no presencia en la bandeja principal. Un correo mal escrito, filtros antispam o fallos del servidor receptor impiden garantizar la recepción. No se reenvían automáticamente mensajes ambiguos o rebotados para evitar duplicados.

## Verificación y puesta en producción

Ejecutar `node --test tests/*.test.mjs`. Las pruebas usan proveedores simulados: no envían mensajes reales ni cobran. Revisar las variables existentes de Cloudflare sin revelar secretos. El cambio no activa ni cambia de proveedor. Para una prueba real, crear una reserva de prueba autorizada y comprobar el evento en el proveedor y la recepción en el buzón. Conservar una versión anterior del Worker para rollback. No reemitir históricos sin revisar su estado.
