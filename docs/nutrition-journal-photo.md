# Análisis de fotos del diario de nutrición

## Configuración del servidor

La función permanece desactivada si falta cualquiera de estas variables:

- `NUTRITION_JOURNAL_PHOTO_OPENAI_API_KEY`: clave del servidor, nunca disponible en el navegador.
- `NUTRITION_JOURNAL_PHOTO_OPENAI_BASE_URL`: URL HTTPS base de OpenAI o de un servicio compatible con el contrato Responses API; por ejemplo, `https://api.openai.com/v1`.
- `NUTRITION_JOURNAL_PHOTO_OPENAI_MODEL`: identificador del modelo con entrada de imagen y salidas JSON Schema estrictas.

El servidor envía `POST {baseUrl}/responses`, una sola imagen JPEG re-encodeada como data URL, una instrucción neutral en el idioma de la cuenta (`en` por omisión, `es` para español), `store: false` y `text.format` con un esquema JSON estricto. La salida esperada es `output[].content[].text` con `{"foods":[{"name":"...","portion":"..."}]}`. No se envía el ID, correo ni otro dato de perfil. Los redireccionamientos se rechazan para que la clave y la imagen no se reenvíen a otro host.

El análisis usa la API Responses y su formato de entrada de imágenes y `text.format` JSON Schema. Antes de habilitar una configuración real, confirma que el modelo elegido admite ambas capacidades y que la política de datos del proveedor es adecuada para este uso. Las pruebas sustituyen `fetch`; no realizan solicitudes externas.

## Límites y cobro de intentos

El servidor acepta archivos JPEG, PNG o WebP de hasta 3.500.000 bytes y solicitudes multipart de hasta 3.750.000 bytes. Reorienta, limita a 20 megapíxeles, reduce el lado mayor a 1.600 píxeles y re-encodea a JPEG antes de llamar al proveedor. No escribe la imagen, el texto de la solicitud ni la respuesta original en almacenamiento.

La validación local de la imagen y la configuración del proveedor ocurren antes de reservar cuota. La reserva atómica se convierte en intento contado justo antes de despachar la solicitud a OpenAI. Cada solicitud despachada cuenta aunque termine en timeout, error HTTP, rechazo, salida ilegible o imagen sin comida identificable. Los reintentos con el mismo `request_id` no vuelven a llamar al proveedor. Si el servidor pierde la confirmación de la base de datos después del despacho, el estado queda contado y bloquea una nueva llamada con ese ID.

Las membresías `regular` usan el límite Básico semanal (inicialmente 3); las `premium` usan el límite diario (inicialmente 10). Los límites se pueden ajustar entre 0 y 1.000 en `/admin/nutrition-journal`. Las cuentas administradoras omiten el límite.

## Contrato del endpoint

`POST /api/nutrition-journal/photo` recibe `multipart/form-data`:

- `photo`: un archivo JPEG, PNG o WebP, máximo 3.500.000 bytes.
- `photo_consent`: el texto exacto `accepted`, después de presentar el aviso y obtener aceptación.
- `request_id`: UUID nuevo para cada foto; reutiliza el mismo UUID solo al reintentar la misma solicitud.

Responde `200 {"description":"..."}` o un error localizado `{"error":"..."}`. Códigos: `400` datos/imagen inválidos; `401` sesión ausente; `403` origen, rol o membresía no autorizados; `409` solicitud ya reservada o enviada; `413` cuerpo demasiado grande; `429` cuota agotada; `503` verificación, reserva, configuración o proveedor no disponibles.

## Aviso que debe mostrarse antes de seleccionar/enviar

**English:** “Before continuing: this photo will be sent to the configured OpenAI or OpenAI-compatible provider to estimate visible foods and portions. GYMX2 will not store the photo or the information sent with it. The estimate may be wrong; review it before adding anything to your journal. Do you agree to send this photo for analysis?”

**Español:** “Antes de continuar: enviaremos esta foto al proveedor configurado, OpenAI o un servicio compatible con OpenAI, para estimar los alimentos visibles y sus porciones. GYMX2 no guardará la foto ni la información enviada. La estimación puede ser incorrecta; revísala antes de añadir algo al diario. ¿Aceptas enviar esta foto para analizarla?”

La interfaz debe capturar esta aceptación antes de iniciar la carga. Debe reducir la imagen en el dispositivo hasta que el archivo pese 3.500.000 bytes o menos y mostrar los mensajes `error` localizados que devuelve el endpoint.
