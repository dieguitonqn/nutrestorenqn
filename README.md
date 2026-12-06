# Nutre Store NQN

Tienda de productos Nutremax para Neuquén. Monorepo con Next.js, Strapi, PostgreSQL, pnpm y Docker Compose.

## Requisitos locales

- Node.js 22 LTS y Corepack
- pnpm 10.33.2
- Docker Engine y Docker Compose

## Arranque local

1. Copiar `.env.example` como `.env` y reemplazar los valores `CHANGE_ME` por secretos aleatorios locales. Si ya existe un `.env`, agregar las variables nuevas de `.env.example`; el código no puede recuperar un valor anterior.
2. Ejecutar `pnpm install` desde la raíz para generar el lockfile.
3. Ejecutar `docker compose up --build`.
4. Abrir la tienda en `http://localhost:3000` y Strapi Admin en `http://localhost:1337/admin`.
5. Crear el primer administrador de Strapi y agregar productos/categorías. Crear un token de API de solo lectura para contenido publicado y guardarlo como `STRAPI_API_TOKEN` en `.env`.
6. En Strapi, configurar **Configuración de la tienda**: teléfono de WhatsApp con código de país, opción de entrega, costo fijo, zona y umbral de poco stock.
7. Elegir `DASHBOARD_EMAIL` y una contraseña única en `.env`. Luego abrir `http://localhost:3000/dashboard/login`.

Las claves de Turnstile incluidas en `.env.example` son claves de prueba oficiales de Cloudflare para desarrollo local. La respuesta de Siteverify con la clave de prueba usa `example.com` como hostname; por eso ese hostname figura en la allowlist local. Antes de publicar, crear el widget real y reemplazar `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` y `TURNSTILE_ALLOWED_HOSTNAMES` por el hostname real, quitando `example.com`. `ORDERS_INTERNAL_SECRET` debe tener el mismo valor para Next.js y Strapi; no se usa en el navegador.

PostgreSQL es un servicio propio del Compose. Su puerto solo se publica en `127.0.0.1` para que una herramienta local como DBeaver pueda conectarse; no se publica en interfaces de red externas. Los datos persisten en el volumen Docker `postgres_data`.

## Producción en VPS con GHCR

El workflow `.github/workflows/publish-images.yml` construye las imágenes de producción y las publica en GHCR al hacer push a `main`, al crear un tag `v*.*.*` o al ejecutar el workflow manualmente. Publica `ghcr.io/<propietario>/nutremax-storefront` y `ghcr.io/<propietario>/nutremax-cms`, con tags `latest` y `sha-<commit>`. El workflow usa `GITHUB_TOKEN`; no necesita un token personal en GitHub Actions.

Después de publicar ambas imágenes, el workflow se conecta por SSH al VPS y actualiza los contenedores. Configurar estos secrets del repositorio en GitHub Actions: `VPS_HOST` (host o IP), `VPS_USER`, `VPS_SSH_KEY` (clave privada) y `VPS_APP_PATH` (directorio que contiene `docker-compose.production.yml` y `.env.production`). `VPS_PORT` es opcional y usa el puerto 22 por defecto. El usuario remoto debe poder ejecutar Docker y tener acceso de lectura a GHCR; si los paquetes son privados, iniciar sesión previamente en GHCR desde ese usuario en el VPS.

Antes del primer build, definir la variable de Actions `NEXT_PUBLIC_TURNSTILE_SITE_KEY` con la clave pública del widget de producción. Es una variable pública que Next.js incorpora durante el build. La clave secreta de Turnstile se configura solo en el VPS.

En el VPS, crear `.env.production` a partir de `.env.production.example`, completar los secretos, y poner el propietario de GitHub en minúsculas en `GHCR_OWNER`. El usuario de Docker debe tener acceso de lectura a los paquetes GHCR privados. El proxy inverso de Nginx debe enviar `nutrestorenqn.diarmodev.com` a `http://127.0.0.1:5005` y `nutrestoreconfig.diarmodev.com` a `http://127.0.0.1:5006`; el proxy gestiona HTTPS y los certificados. Los puertos de la base de datos no se publican.

```sh
docker compose --env-file .env.production -f docker-compose.production.yml pull
docker compose --env-file .env.production -f docker-compose.production.yml up -d
```

En despliegues posteriores, el workflow repite `pull` y `up -d --remove-orphans` automáticamente y elimina las imágenes dangling con `docker image prune -f`. Para fijar una versión concreta, usar `IMAGE_TAG=sha-<commit>` en `.env.production` en lugar de `latest`. PostgreSQL, los archivos subidos a Strapi y los logs de auditoría del storefront se guardan en volúmenes Docker.

## Pedidos, transferencias y avisos por correo

El formulario pide nombre, teléfono y correo electrónico obligatorio. El pedido se guarda pendiente y muestra al cliente un botón opcional para coordinar por WhatsApp. Cuando el correo está habilitado, Strapi envía el aviso al titular **inmediatamente después de guardar el pedido pendiente**, sin esperar su confirmación, con el resumen, el correo del cliente y un enlace al detalle (también después de iniciar sesión). El cliente recibe al mismo tiempo un resumen inicial por correo con productos, cantidades, entrega, total estimado y la aclaración de que debe esperar la confirmación antes de transferir. Ese resumen conserva los precios iniciales aunque se reintente después de un ajuste. Un reenvío con la misma clave de idempotencia recupera el pedido existente y no duplica los correos.

En Strapi → Content Manager hay dos configuraciones nuevas; no necesitan permisos de la API pública:

- **Datos bancarios del vendedor:** cargar tu banco/entidad, titular, CUIL/CUIT, alias y CBU/CVU (22 dígitos) o número de cuenta. Tipo de cuenta e instrucciones son opcionales. Estos son los datos del vendedor que se imprimen en el PDF para que el cliente transfiera.
- **Configuración del correo:** cargar `smtpHost` (servidor relay), `smtpPort`, `smtpUser`, `smtpPassword`, `security`, `senderEmail`, `senderName` y `notificationEmail` (tu dirección para recibir avisos). Activar `enabled` al completar los datos. Para puerto 465 usar `ssl_tls` (SSL/TLS directo); para 587 usar `starttls` (TLS obligatorio). El modo `none` está disponible únicamente para un relay de pruebas local; se rechaza en producción. La cuenta remitente debe estar autorizada por tu proveedor profesional.

La contraseña es de entrada: se escribe en un campo de contraseña, se cifra con AES-256-GCM y nunca se devuelve al navegador. Dejar el campo vacío al editar conserva la contraseña anterior. `EMAIL_SETTINGS_ENCRYPTION_KEY` debe ser un secreto aleatorio estable de al menos 32 caracteres en el servidor CMS. Generarlo con `openssl rand -hex 32`, guardarlo en el entorno y respaldarlo junto con la base; cambiarlo sin volver a cargar la contraseña impide descifrarla. El Compose local lo recibe de `.env`; en producción se declara en `.env.production`. No cargar credenciales en archivos versionados ni habilitar permisos públicos para estas configuraciones.

Los avisos al titular y los tres correos al cliente (resumen inicial, confirmación y recibo) se procesan después de guardar cada etapa. Cada tipo de correo tiene su estado, cantidad de intentos y fecha de envío independientes. Un fallo SMTP no pierde el pedido ni obliga al cliente a repetirlo. La cola persistida se revisa cada 30 segundos y realiza hasta cinco intentos, con esperas de 2, 4, 8 y 16 minutos entre intentos. El panel muestra si el aviso está pendiente, enviado, desactivado o falló, y permite reintentarlo tras corregir la configuración. El detalle distingue el aviso al titular, el resumen inicial al cliente, la confirmación PDF y el recibo PDF, permite reintentar cada uno y actualiza los estados mientras están pendientes. El estado «Enviado» indica aceptación por el relay SMTP; la entrega a la bandeja depende del proveedor. La cola está preparada para una instancia de CMS; un reinicio entre aceptación SMTP y registro del resultado puede repetir un aviso, por eso cada mensaje lleva el mismo identificador del pedido.

En Dashboard → Ver detalle se puede elegir, por cada renglón, **Descuento %** o **Precio final por unidad**, hasta registrar el pago. El porcentaje se aplica siempre al precio original de ese pedido, sin acumular descuentos sucesivos. El servidor calcula en centavos, redondea por unidad a dos decimales y multiplica por cantidad; el envío se suma sin descuento. El historial conserva valores anteriores y nuevos. Guardar los precios antes de cambiar el estado; los importes quedan bloqueados al registrar el pago.

Al **confirmar el pedido**, se valida que tus datos bancarios estén completos, se ajusta el stock y se genera una **confirmación de venta PDF**, con el estilo del recibo, resumen, precios originales y finales, descuentos, entrega, total a transferir y tu cuenta bancaria. **También se envía automáticamente al correo del cliente con el PDF adjunto**, utilizando la configuración SMTP existente; las respuestas se dirigen al remitente profesional. El detalle permite verla, descargarla y compartir el enlace por WhatsApp; para adjuntar el archivo, descargarlo y agregarlo al chat. El PDF conserva una copia de los importes y datos bancarios. Cambiar precios de un pedido confirmado genera una nueva versión con los datos bancarios de su confirmación anterior. «Emitir versión con datos bancarios actuales» permite incorporar un cambio de cuenta explícitamente. Cada nueva versión se envía también al cliente; el correo y el adjunto usan el total y el PDF de esa versión. Un envío anterior que termine después de una actualización no puede marcar como enviada la nueva confirmación. La confirmación pide explícitamente enviar el comprobante bancario **en formato PDF por WhatsApp**, indicando el número de pedido; también incluye el WhatsApp de la tienda cuando está configurado. Las versiones anteriores conservan su enlace y se muestran como reemplazadas en el panel; compartir siempre la actual.

Al **marcar la transferencia recibida**, se genera el **recibo de pago** con los importes finales acordados y se envía automáticamente al cliente con el PDF adjunto. El recibo tiene cola y reintento independientes; una falla SMTP no revierte la acreditación. Regenerar un recibo ya enviado no dispara otro correo. Este correo confirma el pago; la entrega se registra por separado. Los dos tipos de PDF se guardan bajo `public/uploads` y persisten en el volumen `cms_uploads`; sus enlaces usan tokens aleatorios y no están indexados. Cualquiera que reciba un enlace puede abrir ese documento. La transferencia se sigue verificando manualmente. Los pedidos anteriores conservan sus datos; si no tienen correo, se muestra «Sin correo» y se puede compartir su confirmación por WhatsApp. `customerEmail` es opcional en el esquema para mantener esos registros, pero se exige y valida al crear pedidos nuevos desde la tienda.

En Dashboard → Ver detalle → **Comprobantes bancarios del cliente**, el titular carga manualmente el PDF recibido por WhatsApp. El sistema no accede a los adjuntos de WhatsApp de forma automática. Se admite un archivo de hasta 5 MB por carga, hasta 20 por pedido, con validación de extensión, tipo, cabecera y cierre PDF. Se conserva el original con un identificador aleatorio, fecha, usuario que lo cargó, origen declarado, importe y número de confirmación vigentes y SHA-256. El mismo archivo no se duplica dentro del pedido. Cada incorporación queda en su historial; al registrar el pago también se guardan los identificadores de los comprobantes disponibles en ese momento. Cargar el archivo no marca la transferencia como recibida. Se pueden seguir adjuntando documentos después del pago o de una cancelación para completar el historial.

Los comprobantes bancarios se guardan **fuera de `public`**, en `apps/cms/private/payment-proofs`, dentro del volumen Docker `cms_payment_proofs`. Solo se descargan desde el panel autenticado, por una ruta interna protegida; cada lectura vuelve a verificar el hash y responde sin caché. No se publican en la biblioteca de medios de Strapi ni se crean rutas para reemplazar o borrar originales. Las API de carga y descarga registran la operación de auditoría sin copiar el contenido del archivo a los logs. La huella detecta cambios respecto de los metadatos guardados; no autentica al banco emisor ni sustituye verificar la acreditación.

Para desplegar, actualizar las imágenes de `cms` y `web` juntas; esta ampliación usa el mismo SMTP y la misma clave ya configurados. En una instalación nueva, configurar la clave de cifrado y completar los dos contenidos en Strapi. **Actualizar también `docker-compose.production.yml` en la VPS**: el servicio CMS ahora monta `cms_payment_proofs:/workspace/apps/cms/private/payment-proofs` y el archivo declara ese volumen. Debe incluirse en los respaldos junto con PostgreSQL y `cms_uploads`. Si Nginx conserva su límite predeterminado de 1 MB, configurar `client_max_body_size 6m;` en el servidor o ubicación de la tienda para permitir PDFs de hasta 5 MB. Strapi incorpora los campos nuevos al arrancar. Antes de usar avisos reales, verificar los datos SMTP con el proveedor y un pedido de prueba autorizado.

Verificación automatizada del flujo: `pnpm --filter @nutremax/cms test:orders`. Usa servicios de datos y transporte SMTP simulados; no envía correos reales ni modifica el catálogo.

## Aplicación instalable (PWA)

La tienda puede instalarse como **Nutre Store NQN**, con sus íconos y una ventana propia. El manifiesto se sirve en `/manifest.webmanifest`; la aplicación abre el catálogo en `/` y permite acceder al panel con su autenticación habitual.

- **Android y navegadores compatibles:** aparece «Instalar app» cuando el navegador habilita la instalación. También puede usarse la opción de instalación de su menú.
- **iPhone/iPad:** abrir la tienda en Safari, tocar Compartir y elegir «Agregar a inicio». El botón de la tienda muestra estas instrucciones cuando corresponde.
- **Sin conexión:** después de una primera visita con Internet, una navegación sin servidor muestra una pantalla neutra con «Volver a intentar». Al recuperar conectividad, esa pantalla vuelve a cargar. Con la tienda abierta, se muestra un aviso de falta de conexión. El carrito sigue usando su almacenamiento local habitual.
- **Datos actuales:** el service worker solo guarda la pantalla neutra e íconos públicos. No almacena catálogo HTML, precios, pedidos, respuestas de API, dashboard, PDFs ni comprobantes privados, ni encola pedidos o pagos para enviarlos después.
- **Actualizaciones:** cada build genera una versión nueva de `public/sw.js`. Al detectarla aparece «Actualizar / Más tarde». Solo se recarga la pestaña donde el usuario acepta actualizar; las otras conservan lo escrito y ofrecen recargar cuando estén listas. También se comprueban actualizaciones al volver a la app y cada hora mientras está visible.

Para desplegar esta etapa, reconstruir y actualizar la imagen **web** con `pnpm --filter @nutremax/storefront build` (el Dockerfile ya usa este comando). El build genera el worker automáticamente desde `src/pwa/service-worker.js`; no editar ni versionar el archivo generado. No hacen falta variables ni cambios adicionales en Strapi o Compose para la PWA. En producción se requiere **HTTPS**. Nginx/CDN debe respetar los encabezados de `/sw.js`, que se sirve sin caché HTTP, y permitir que Next.js sirva el manifiesto, los íconos y `offline.html`. El worker no se registra con `next dev`; localhost permite probarlo con un build de producción.

Pruebas de manifiesto, íconos, funcionamiento sin conexión, aislamiento de datos y ciclo de actualización: `pnpm --filter @nutremax/storefront test:pwa`. Esta etapa no incluye notificaciones push; los avisos por correo conservan su flujo actual. [Guía de PWA de Next.js](https://nextjs.org/docs/app/guides/progressive-web-apps).

## Observabilidad y auditoría

- Las API de Next.js y todas las solicitudes que llegan a Strapi escriben eventos JSON Lines en `./logs/`, montado en los servicios como volumen persistente. Cada línea registra fecha UTC, servicio, método, ruta, estado HTTP, duración e identificador de solicitud; las acciones del panel incluyen el email configurado, y Strapi agrega el usuario autenticado, el tipo de contenido/campos modificados y, para cambios de pedidos, la acción y el identificador del pedido.
- Para evitar guardar credenciales y datos personales innecesarios, no se registran cuerpos, contraseñas, tokens, teléfonos, direcciones ni motivos/notas. El identificador del pedido, la IP cliente y las rutas quedan registrados para poder correlacionar operaciones.
- Los archivos de auditoría se rotan al superar 20 MiB, con un archivo por día como mínimo. Se conservan hasta que se borren manualmente: esto requiere vigilar el espacio del disco y respaldar `./logs/` junto con los volúmenes.
- PostgreSQL guarda logs de conexiones, desconexiones y consultas que duran al menos un segundo dentro del volumen `postgres_data` (`PGDATA/log`), con rotación diaria y límite de 100 MiB por archivo. Estos logs sobreviven a recrear el contenedor, igual que los datos.
- Los logs estándar de Docker también usan rotación de 10 MiB por archivo y 5 archivos por contenedor. Se consultan con `docker compose logs`; la auditoría persistente está en `./logs/` y PostgreSQL en el volumen de datos.
- `docker compose down` conserva los volúmenes. `docker compose down -v` los elimina; antes de usarlo, respaldar `postgres_data` y `./logs/`. La recreación de imágenes/contendedores por sí sola no elimina esos datos.

La auditoría HTTP registra accesos y resultados, no una copia de cada valor anterior/nuevo del contenido. Para tener ese historial de cambios funcionales detallado, habría que agregar un registro de auditoría de negocio por entidad y una política de retención/backup acorde.

## Estado del código

La tienda ahora incluye creación de pedidos pendientes con validación de Turnstile en servidor, precios y stock recalculados en Strapi, protección de doble envío y redirección manual a WhatsApp. El panel privado incluye lista paginada por estados, detalle del pedido, notas internas, historial, contacto al comprador, confirmación con ajuste de stock, registro manual del pago y entrega, cancelación con motivo y CSV de la vista filtrada.

Al marcar una transferencia como recibida, el sistema emite un comprobante PDF con el logo de Nutre Store NQN, nombre y teléfono del cliente, fechas, pedido, productos y presentaciones, cantidades, precios unitarios, subtotal, entrega y total pagado. El PDF queda guardado en el volumen persistente de archivos subidos de Strapi. En Dashboard → Ver detalle, el bloque «Comprobante de pago» permite descargar el archivo, abrirlo o compartir un enlace por WhatsApp al teléfono indicado en el pedido. La tabla también ofrece «Descargar PDF». «Regenerar comprobante PDF» regenera los comprobantes anteriores conservando su número, enlace y fechas. Los pedidos pagados o entregados que todavía no tienen comprobante muestran «Generar comprobante PDF»; esto no vuelve a registrar el pago ni modifica el stock. Es una constancia interna de pago, no una factura fiscal. Para desplegar este cambio hay que actualizar las imágenes de `cms` y `web`.

Quedan para los siguientes bloques del dashboard: resumen mensual y tendencias, filtros detallados por columna, edición de cantidades/datos de entrega antes del pago y los flujos separados de reintegro, devolución y cambio de productos. El resumen de WhatsApp requiere que se configure el número en Strapi. Los pedidos no reservan stock hasta que se confirman desde el panel.

## Seguridad

- No commitear `.env` ni secretos.
- No habilitar permisos públicos de escritura para pedidos.
- Mantener el token de Strapi solo en el servidor Next.js y con permiso de lectura.
- No activar permisos públicos de lectura ni escritura del tipo de contenido Pedido; el storefront utiliza las rutas internas protegidas entre servidores.
- Las claves de Turnstile de prueba solo se usan en localhost. Configurar claves y dominios reales en producción.
- No exponer el puerto PostgreSQL fuera de localhost.
- Los valores de `.env.example` son marcadores de desarrollo; no sirven para producción.
