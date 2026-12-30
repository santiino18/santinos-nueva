# Límite de turnos activos

La API de clientes admite un máximo de tres turnos activos por número de
contacto. Se aplica conjuntamente a reservas en efectivo y a reservas online,
incluyendo pagos pendientes que todavía retienen un horario. Se cuentan turnos
confirmados o pendientes desde hoy, incluido un turno en curso hasta su hora
prevista de fin. Las reservas realizadas, canceladas, vencidas, ausentes o
anteriores no cuentan. Las reservas de pruebas de Mercado Pago quedan aisladas.

La comprobación ocurre en la misma transacción que asigna el horario e inserta
el turno, antes de crear una orden externa o encolar un mensaje. Las solicitudes
idempotentes existentes mantienen su comportamiento. La cuarta devuelve HTTP
409, `code: "booking_limit"`, con texto de ayuda: no se crea una orden, reserva
ni correo. El panel autenticado puede seguir creando manualmente excepciones;
dichas reservas reales cuentan al intentar una nueva reserva pública.

Se compara el número original sin modificar datos guardados, contemplando
separadores y prefijos argentinos +54, +54 9, 0, 15 y formatos locales rosarinos.
Se conserva el teléfono tal como fue ingresado para otros usos. No se usa el
email como identidad, ya que también puede ser compartido. El número se declara
sin verificación de titularidad; esta regla limita por contacto pero no prueba
la identidad de una persona, y los contactos compartidos comparten el límite.
Los formatos domésticos 15 ambiguos conservan sus posibles coincidencias.

Los registros anteriores permanecen intactos. La regla nunca cancela ni
rechaza la confirmación de un pago ya iniciado: un pago tardío o una excepción
manual puede dejar más de tres turnos existentes; en ese caso se impiden nuevas
reservas de clientes hasta bajar del límite. El índice aditivo
`appointment_active_day` mejora la búsqueda sobre estados y fechas activas.

Pruebas locales con SQLite y proveedores simulados:
`node --test tests/*.test.mjs`.
