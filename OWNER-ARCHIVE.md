# Archivo reversible y verificación de pago (dueño)

- El nuevo control «Archivar turno» permite despejar la lista de turnos sin
  borrar historial, información contable, reservas, órdenes o correos.
- Es exclusivo del dueño; únicamente turnos vencidos/cancelados sin cobro.
  Para Mercado Pago, solo una creación rechazada sin orden, o una orden
  terminal cuya respuesta autenticada confirme importe pagado cero y ningún
  intento pendiente, capturado o disputado. Los registros terminales anteriores
  a esta actualización deben verificarse de nuevo antes de archivarlos.
- «Mostrar solo turnos archivados» respeta las fechas y los filtros vigentes.
  El botón «Restaurar» es reversible. Los resúmenes históricos conservan todos
  los registros. Si aparece un cobro, revisión u otro estado relevante posterior,
  el turno vuelve automáticamente a la vista normal.
- «Verificar pago» ahora se muestra también si no hay número de orden; busca
  por referencia interna y consulta la orden con la API de Mercado Pago. La
  acción nunca genera nuevas órdenes, cancelaciones, cobros o reembolsos.
  Puede conciliar un pago ya realizado y, de corresponder, confirmar el turno
  y activar la notificación normal. No hallar una orden no prueba que no hubo
  cobro. Se informa ese caso, error de proveedor o revisión sin hacer una
  afirmación infundada.
- Migración aditiva: `appointments.archived_at`, `mp_orders.archive_verified_unpaid`
  y dos disparadores de SQLite para restauración automática segura.
- Pruebas aisladas: `node --test tests/*.test.mjs`. No se utilizaron reservas,
  pagos ni correos reales. La UI se verifica en el HTML servido por el Worker
  y con análisis sintáctico de scripts; control móvil de 44px, sin navegador
  móvil real disponible localmente.

## Estado del correo (solo dueño)

Cada turno muestra la dirección de contacto declarada y almacenada en la
reserva, la categoría de envío, proveedor conocido y, cuando corresponda,
la hora de aceptación o del siguiente reintento. «Aceptado por proveedor
(recepción no verificada)» no equivale a entrega en bandeja de entrada.
La consulta se limita al período del panel y a los turnos de hoy; no
expone identificadores de mensajes, URLs, tokens ni errores internos. La
dirección y el diagnóstico detallado no aparecen en panel de barberos,
API pública ni consulta del cliente por enlace. No se agregaron reenvíos
ni cambios de proveedor.
