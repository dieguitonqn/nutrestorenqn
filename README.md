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

Antes del primer build, definir la variable de Actions `NEXT_PUBLIC_TURNSTILE_SITE_KEY` con la clave pública del widget de producción. Es una variable pública que Next.js incorpora durante el build. La clave secreta de Turnstile se configura solo en el VPS.

En el VPS, crear `.env.production` a partir de `.env.production.example`, completar los secretos, y poner el propietario de GitHub en minúsculas en `GHCR_OWNER`. El usuario de Docker debe tener acceso de lectura a los paquetes GHCR privados. El proxy inverso de Nginx debe enviar `nutrestorenqn.diarmodev.com` a `http://127.0.0.1:5005` y `nutrestoreconfig.diarmodev.com` a `http://127.0.0.1:5006`; el proxy gestiona HTTPS y los certificados. Los puertos de la base de datos no se publican.

```sh
docker compose --env-file .env.production -f docker-compose.production.yml pull
docker compose --env-file .env.production -f docker-compose.production.yml up -d
```

En despliegues posteriores, repetir `pull` y `up -d`. Para fijar una versión concreta, usar `IMAGE_TAG=sha-<commit>` en `.env.production` en lugar de `latest`. PostgreSQL, los archivos subidos a Strapi y los logs de auditoría del storefront se guardan en volúmenes Docker.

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

Al marcar una transferencia como recibida, el sistema emite un comprobante PDF con el logo de Nutre Store NQN, nombre y teléfono del cliente, fechas, pedido, productos y presentaciones, cantidades, precios unitarios, subtotal, entrega y total pagado. El PDF queda guardado en el volumen persistente de archivos subidos de Strapi. En Dashboard → Ver detalle, el bloque «Comprobante de pago» permite descargar el archivo, abrirlo o compartir un enlace por WhatsApp al teléfono indicado en el pedido. La tabla también ofrece «Descargar PDF». «Actualizar PDF con logo» regenera los comprobantes anteriores conservando su número, enlace y fechas. Los pedidos pagados o entregados que todavía no tienen comprobante muestran «Generar comprobante PDF»; esto no vuelve a registrar el pago ni modifica el stock. Es una constancia interna de pago, no una factura fiscal. Para desplegar este cambio hay que actualizar las imágenes de `cms` y `web`.

Quedan para los siguientes bloques del dashboard: resumen mensual y tendencias, filtros detallados por columna, edición de pedidos antes del pago y los flujos separados de reintegro, devolución y cambio de productos. El resumen de WhatsApp requiere que se configure el número en Strapi. Los pedidos no reservan stock hasta que se confirman desde el panel.

## Seguridad

- No commitear `.env` ni secretos.
- No habilitar permisos públicos de escritura para pedidos.
- Mantener el token de Strapi solo en el servidor Next.js y con permiso de lectura.
- No activar permisos públicos de lectura ni escritura del tipo de contenido Pedido; el storefront utiliza las rutas internas protegidas entre servidores.
- Las claves de Turnstile de prueba solo se usan en localhost. Configurar claves y dominios reales en producción.
- No exponer el puerto PostgreSQL fuera de localhost.
- Los valores de `.env.example` son marcadores de desarrollo; no sirven para producción.
