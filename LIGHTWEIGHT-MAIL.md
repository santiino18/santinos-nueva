# Confirmación liviana de reserva y asunto por turno

La nueva plantilla usa texto y color de Santino’s, sin imágenes remotas, píxeles,
fuentes externas ni contenido oculto. Tiene una acción principal y enlaces
secundarios a Google y Apple Calendar, mapa y WhatsApp. Conserva fecha, hora,
servicio, barbero, duración y código, e indica el importe pendiente de pago en
el local cuando corresponde. No es un recibo. El asunto de cada reserva es:

`Santino’s | Tu turno está confirmado · SNT-XXXXXXXX`

El código es el de la reserva existente (ocho caracteres hexadecimales en
mayúscula); no se agrega nombre, teléfono ni email al asunto. El preview no
representa una reserva real y mantiene el asunto legado.

## Despliegue en orden (importante)

1. En el Apps Script privado ya autorizado, ampliar exclusivamente la
   validación existente del asunto, manteniendo HMAC, límites, idempotencia
   y todas las demás verificaciones. Deben aceptarse el asunto previo exacto
   y el nuevo formato estricto. Por ejemplo:

   ```javascript
   const subjectOK = subject =>
     typeof subject === "string" &&
     (subject === SUBJECT ||
      (subject.length === SUBJECT.length + 15 &&
       /^Santino’s \| Tu turno está confirmado · SNT-[A-F0-9]{8}$/.test(subject)));
   // Sustituir p.subject !== SUBJECT por !subjectOK(p.subject).
   ```

   Actualizar la implementación de la web app existente, no crear otra ni
   cambiar URL, credencial, remitente o esquema firmado. Comprobar un envío
   de prueba controlado/expresamente autorizado antes de cambiar el backend.
2. Publicar el Worker con la nueva plantilla. Apps Script y Brevo aceptan
   ambos asuntos en el adaptador. La migración aditiva agrega
   `booking_emails.template_version` con valor predeterminado legado 1.
   Bajo transacción, solo un mensaje sin ningún intento previo selecciona
   y persiste v2; los intentados conservan v1 y el ID original de reintento.
   De esta forma, ni el fingerprint ni la búsqueda Brevo por asunto cambian
   durante una conciliación de la plantilla previamente implementada.
   La cola, el estado aceptado y los envíos históricos no se reinician.
3. Verificar con destinatario controlado que reciba una nueva reserva real
   autorizada. Un proveedor que acepta el mensaje no garantiza que llegue a
   bandeja principal, y la plantilla reducida no prueba por sí misma la
   causa de la entrega anterior. No reenviar automáticamente mensajes
   históricos aceptados o inciertos.

En caso de revertir, no desplegar una versión anterior que desconozca
`template_version` mientras existan reintentos v2; preferir un parche de
avance que mantenga ambos formatos y el estado/idempotencia. La compatibilidad
con la plantilla v1 corresponde a la versión inmediatamente anterior; no
reconstruye contenidos históricos más antiguos.

Pruebas: `node --test tests/*.test.mjs`; incluye firmas, asuntos permitidos
y rechazados, enlace de consulta y calendarios, datos monetarios solo para
efectivo, ausencia de imágenes, HTML reducido, reintentos con el asunto y
cuerpo v1 exactos, y conciliación Brevo v1 sin segundo POST.
