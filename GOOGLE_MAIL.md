# Proveedor alternativo temporal para confirmaciones de reserva

El backend conserva la cola SQLite, el control de concurrencia (hasta tres envíos simultáneos), las citas, los pagos y las plantillas existentes. No envía correo durante las pruebas locales. Brevo sigue siendo el proveedor por defecto si EMAIL_PROVIDER no se especifica.

## Activación segura
1. En la cuenta de Google de Santino's, desplegar el Apps Script como aplicación web, ejecutar como el propietario de esa cuenta y autorizar exclusivamente MailApp y el almacenamiento de su registro de idempotencia. El receptor debe verificar la firma HMAC y la antigüedad de cada solicitud antes de procesar. No colocar el secreto en el código ni en GitHub.
2. En Cloudflare Worker **santinos-nueva**, cargar como Secrets:
   - GOOGLE_MAIL_WEBAPP_URL: URL real HTTPS de Google Apps Script que termina en `/macros/s/.../exec`.
   - GOOGLE_MAIL_SHARED_SECRET: exactamente el mismo secreto que el receptor; al menos 32 caracteres, preferentemente 64 hex aleatorios sin espacios.
3. Cargar como variable de texto EMAIL_PROVIDER = google_apps_script. No eliminar ni cambiar configuraciones de Mercado Pago, sesiones, otras variables ni las claves de Brevo. Se conserva `keep_vars:true`.
4. Verificar `GET /api/public` -> `email.enabled:true`, `provider:"google_apps_script"`, `apiKey:true`, `senderEmail:true`. Esos dos booleanos legacy son indicadores de credencial y configuración de remitente/endpoint del proveedor elegido. No se devuelve URL ni secreto. Este indicador solo acredita configuración sintáctica, **no** una prueba de entrega.
5. Probar el script/Worker en entorno aislado con una dirección autorizada, nunca con clientes reales ni cobros de prueba. Confirmar el mensaje en la bandeja del destinatario.

Contrato: POST JSON HTTPS `{payload:"<cadena JSON exacta>",signature:"<HMAC-SHA256 hexadecimal minúscula>"}`, con payload `{id,ts,to,subject,html,text,name}`. ID UUID persistido, ts milisegundos, un destinatario, nombre de remitente fijo. El HMAC se calcula con los bytes UTF-8 exactos de payload. El receptor debe responder JSON `{ok:true,id}` del mismo ID solo cuando MailApp aceptó el envío o su registro durable acredita aceptación anterior. Si queda incierto/crash durante envío, `{ok:false,code:"send_uncertain",retryable:false}`; no volver a enviar a ciegas. Para cuota/ocupado/config faltante: `quota_exceeded`, `busy`, `not_configured` retryable true sin intento de MailApp. Fallos de autenticación, payload y fecha: `unauthorized`, `invalid_payload`, `expired_request` retryable false, antes de llamar MailApp.

El adapter autoriza solo `script.google.com/macros/s/<id>/exec`. Si ContentService redirige con 302/303, permite una sola lectura GET HTTPS de `script.googleusercontent.com/macros/echo` sin reenviar payload ni firma al destino; cualquier otra redirección, contenido o identificador incorrecto se trata como incierto. Timeout total de red 15 segundos. Nunca termina el flujo como "enviado" a partir de HTML, un 200 genérico, un ID distinto o una respuesta incierta. Una respuesta exitosa indica aceptación por Apps Script/MailApp, no entrega final ni ausencia de spam.

## Idempotencia y regreso a Brevo
- Cada fila persiste el proveedor del primer intento. Los intentos existentes se migran conservadoramente como Brevo; nunca se cambian sus ID ni estados de entrega retroactivamente.
- Filas sin intento usan el proveedor seleccionado. Filas ya intentadas con otro proveedor conservan el original y esperan; **nunca hay fallback automático** ni doble envío por cambiar de proveedor.
- Reintentos Google usan siempre el mismo ID durable. El registro de idempotencia en Apps Script debe sobrevivir reinicios y no permitir reenvío si quedó en estado incierto; nunca borrar IDs que aún puedan reintentarse. Se detiene para revisión tras incertidumbre final del script o si persiste más de 2h/u 8 intentos.
- Para volver a Brevo, cambiar EMAIL_PROVIDER = brevo y comprobar BREVO_API_KEY/BREVO_SENDER_EMAIL. Las filas nuevas/sin intento se procesan con Brevo; los intentos Google pendientes no se reenvían automáticamente por Brevo. Las filas Brevo retenidas vuelven a ser elegibles según sus tiempos previos y protección de idempotencia. Eliminar las variables Google es opcional, no es necesario para el cambio.

## Cuota y backlog
- MailApp para cuenta personal tiene cuota de hasta 100 destinatarios/día según [cuotas oficiales](https://developers.google.com/apps-script/guides/services/quotas). Google reinicia cuota 24 horas después del primer uso y puede modificar los límites. El script debe comprobar `MailApp.getRemainingDailyQuota()`; es la fuente real, incluyendo otros envíos de esa cuenta.
- Defensa adicional: el Worker limita a 100 IDs potencialmente enviados en una ventana móvil de 24h, mediante tabla durable. Los reintentos del mismo ID no consumen otro ID de la cuota local. Se cuenta conservadoramente un intento aunque su resultado sea desconocido; no garantiza que 100 envíos puedan completarse.
- Si Google responde cuota agotada, se mantiene pendiente y se espera una hora antes de volver a comprobar. No se marca como enviado ni se consume el presupuesto de intentos por un error de cuota. Los avisos de confirmación nuevos se preparan de inmediato cuando hay cuota y el proveedor está operativo; no hay retraso artificial de veinte segundos. No prometer recepción en 20 segundos.
- Al activar Google, una confirmación sin entregar con antigüedad superior a 24h o con turno ya iniciado/pasado se conserva en la cola con `last_error=backlog_revisar`, `next_retry=0`; necesita revisión manual, no se envía automáticamente. Cancelados, realizados, ausentes y modo de prueba no se envían. No borrar datos ni modificar turnos para "liberar" este backlog. Si el dueño desea reenviar una confirmación retenida, verificar primero estado, proveedor original, si se entregó antes, que la cita siga vigente y autorización específica.
- No mostrar datos privados de cola en el navegador; estado público mantiene los campos existentes. No registrar payloads, IDs de reserva, URL de endpoint, credenciales o información de clientes en observabilidad.

## Pruebas locales
```sh
node --test tests/google-mail.test.mjs tests/flow.test.mjs tests/closures.test.mjs tests/reviews.test.mjs
```
Mocks verifican código de firma, redirecciones controladas, resultado estricto, cuota, envío incierto, doble solicitud, pin por proveedor, activación sin config, backlog y todas las regresiones. La base y datos de prueba son sintéticos. No se verificó despliegue, autorización Google, cuota real ni recepción real; esas validaciones requieren la cuenta autorizada del dueño.

Referencias de protocolos: [Google ContentService y redirección](https://developers.google.com/apps-script/guides/content), [MailApp](https://developers.google.com/apps-script/reference/mail/mail-app).
