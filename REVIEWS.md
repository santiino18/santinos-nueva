# Opiniones verificadas · despliegue por etapas

## Configuración y publicación
1. Desplegar **primero** este Worker backend `santinos-nueva` con la migración aditiva v2 del Durable Object SQLite `SantinoReviews`. Mantener intacta la migración v1 de `NuevaAgenda` y sus variables/secrets. El nuevo objeto tiene su propia base SQL y no contiene información privada de la agenda.
2. Verificar lectura de `/api/public`, login normal del dueño y la ruta nueva `/api/reviews/owner` (autenticada). No generar reservas reales para probar.
3. Desplegar después `santinos-nueva-clientes` con el binding remoto REVIEWS (`script_name:santinos-nueva`, `class_name:SantinoReviews`), conservando su binding AGENDA. Si no está listo el nuevo objeto, la web sigue disponible y el módulo muestra una incidencia independiente.
4. Abrir cliente, revisar estado vacío, no publicar datos de ejemplo, verificar que el sitio muestra servicios y turnos. Para una prueba de punta a punta que no afecte datos reales, usar entorno de desarrollo separado o las pruebas locales.
5. El enlace de reseña está configurado para el dominio público actual `https://santinos-nueva-clientes.s15472173.workers.dev/`. Al migrar a dominio propio, actualizar el enlace en la respuesta de `/api/reviews/issue` y verificar que el origen de la app sea el nuevo dominio. No necesita Brevo ni enviar mensajes.

## Uso
En el panel dueño, buscar un turno de una visita real marcada como realizada (y cuyo tiempo agendado terminó). Tocá «Enlace de opinión», confirmá que fue real, copiá y compartí manualmente con el cliente. Turnos de pago en modo test, no pagados online, pendientes, cancelados, ausentes, vencidos y futuros no son elegibles. Los turnos locales realizados deben confirmarse explícitamente como reales, ya que la agenda no guarda un indicador separado de datos de prueba para los registros creados manualmente. Reemitir invalida el enlace anterior. El enlace vive 14 días; una opinión por turno. Si el cliente perdió la pestaña después de abrir el enlace, debe volver a abrir el original o solicitar uno nuevo.

El nombre/alias es público y opcional. Comentarios de 2–600 caracteres sin datos de contacto ni enlaces; cualquier puntuación válida de 1–5 y medios puntos se publica. La sección de gestión permite ocultar solo tras seleccionar una causa de moderación permitida y restaurar; cada acción conserva registro en el objeto. El sistema no permite filtrar por puntuación. La política de no ocultar críticas válidas depende de que el moderador utilice las causas honestamente. No hay garantía de detectar todas las divulgaciones de información personal en texto libre; requiere moderación.

La llave va en el fragmento de URL, no en query ni en rutas HTTP; el cliente la quita de la barra de direcciones y la guarda únicamente en memoria mientras completa el formulario. Al enviar, viaja por JSON HTTPS. Solo se conserva su hash SHA-256. No registrar cuerpos de solicitudes de reseñas ni respuestas con enlaces en observabilidad personalizada. No enviar capturas con tokens. No se copia correo, teléfono, pago, nombre del turno o barbería a la base de reseñas. El endpoint público solo devuelve alias opcional, comentario y puntuación.

## Pruebas
- Backend: `node --test tests/flow.test.mjs tests/reviews.test.mjs` (Node 24, SQLite local).
- Cliente: `node --test tests/client.test.mjs tests/reviews.test.mjs`.
- Simulación UI móvil de ambas vistas con Playwright y Chromium local: desde el backend, `python tests/reviews-ui.py ../santinos-opiniones-clientes`; configurar CHROMIUM_PATH si el navegador está instalado en otra ruta.
- Los 15 ejemplos son ficticios, están en `tests/reviews-demo.json`, claramente rotulados y usados exclusivamente por la simulación local: no son importados en Workers ni publicados.
- No se realizó despliegue ni pruebas con cobros, clientes o turnos reales en esta implementación.
