# Memoria de proyecto — Tienda Nutremax

**Versión:** borrador 2.7 · **Fecha:** 16 de noviembre de 2026  
**Estado:** alcance funcional suficiente para el MVP. La implementación inicial ya comenzó; la publicación requiere completar y verificar la base de seguridad y despliegue descrita en este documento.

## 1. Propósito

Crear una tienda web simple, de tema oscuro y compra directa, para vender productos Nutremax como revendedor en Neuquén capital y alrededores. El pedido se coordina por WhatsApp, sin pasarela de pago. La aplicación también debe permitir al titular seguir pedidos y ventas concretadas.

**Nombre de la tienda:** Nutre Store NQN. **Subdominio elegido:** `nutrestore.diarmodev.com`.

## 2. Usuarios y acceso

- **Compradores:** consultan productos y realizan pedidos sin crear una cuenta.
- **Titular/revendedor:** único usuario del dashboard y, por ahora, único editor del catálogo.
- Las pantallas de gestión deben ser privadas. El acceso público solo permite consultar el catálogo publicado y crear pedidos mediante el flujo previsto.

## 3. Experiencia de compra

1. El comprador explora productos, variantes y promociones en tarjetas visuales con nombre, descripción breve, precio y una indicación de disponibilidad, sin mostrar la cantidad exacta.
2. Los productos sin stock permanecen visibles, se muestran en gris, no permiten agregarse y aparecen al final del catálogo. Los demás permiten seleccionar cantidad sin superar el stock real de esa variante, validado por el servidor.
3. Al agregar un producto, el carrito se abre como panel lateral derecho. El comprador puede revisar artículos, sumar/restar unidades o quitar artículos; el carrito persiste en `localStorage`.
4. Al finalizar la selección, aparece una ventana de confirmación con el resumen del carrito y un formulario para los datos requeridos. El comprador elige retiro o entrega a domicilio, si el titular la tiene habilitada. La entrega se ofrece solo en la zona centro de Neuquén capital y tiene costo fijo. Se solicitan nombre y teléfono, y dirección solo para entrega.
5. Al confirmar, el servidor verifica el control anti-bot, revalida disponibilidad y precios actuales, calcula el total y guarda el pedido con una copia histórica de productos, variantes, precios, cantidades y costo de envío aplicado. El pedido queda **pendiente** y no reserva stock.
6. Tras guardar el pedido, se muestra una confirmación con su número y estado pendiente. Desde allí se abre manualmente WhatsApp al número del revendedor con el resumen preparado; el comprador toca **Enviar**. Abrir el chat no envía el mensaje ni confirma que se haya recibido. No se integrará la API de WhatsApp para envío automático. Se propone permitir copiar el resumen si WhatsApp no abre o el comprador quiere enviarlo más tarde. El número no se muestra en el botón, HTML ni JavaScript público; el botón pasa por una ruta del servidor que redirige a WhatsApp. El número puede quedar visible al abrir WhatsApp o inspeccionar la red, porque el enlace de click-to-chat necesita el teléfono de destino.
7. El titular actualiza manualmente el estado conforme avance la operación: **pendiente → confirmado → pagado → entregado**. La cancelación, devolución posterior a la entrega y cambio de producto siguen flujos separados definidos en la sección 4.

El carrito local solo guarda identificadores de producto/variante y cantidades; no guarda datos personales, credenciales ni precios como autoridad. El backend recalcula importes para evitar confiar en datos alterables del navegador. El pedido y su precio histórico quedan en el backend.

## 4. Estados y reglas de ventas

- **Pendiente:** pedido guardado; falta coordinar o confirmar con el comprador. No reserva stock.
- **Confirmado:** titular y comprador acordaron pedido, disponibilidad y entrega. En este punto se reserva o descuenta el stock; una cancelación libera las unidades.
- **Pagado:** el comprador envió el comprobante de transferencia por la conversación de WhatsApp y el titular verificó que el dinero se acreditó, marcando manualmente el pedido; falta entregar o hacer retirar el pedido.
- **Entregado:** producto entregado o retirado. Este es el estado que cuenta como venta realizada para ingresos.
- **Cancelado:** pedido no entregado que se canceló por el flujo manual; si ya estaba pagado, se completa la cancelación una vez efectuado y registrado el reintegro.

El dashboard separa **pedidos en proceso** (pendientes, confirmados y pagados), **ventas realizadas** (entregados) y cancelados, para no mezclarlos. Registra fecha de creación, pago, entrega y reintegro por separado. Las ventas brutas se agrupan por fecha de entrega; los reintegros se contabilizan en el mes en que se devolvió el dinero; las ventas netas son ventas brutas menos reintegros. Medios de pago: transferencia, registrada manualmente. No habrá cobro en línea en esta etapa.

## 5. Catálogo y gestión

El catálogo se administra en Strapi e incluye productos, variantes, imágenes, precios, promociones, stock interno, categorías y parámetros de entrega. Solo se muestran productos publicados. La tienda ofrece búsqueda por nombre y descripción, y filtros por categoría y precio, sin navegar entre múltiples pestañas. La disponibilidad pública usa etiquetas como **Disponible**, **Quedan pocas** y **Agotado**, sin publicar cantidades exactas. El umbral de “Quedan pocas” será configurable; 2 unidades es una referencia inicial. La disponibilidad se calcula por variante. Los artículos agotados quedan visibles, desactivados y al final del catálogo.

La entrega a domicilio es una opción que el titular puede activar o desactivar desde Strapi. Cuando está activa, se limita a la zona centro de Neuquén capital y aplica un costo fijo. Tanto el interruptor de entrega, como el monto y los límites de la zona serán parámetros configurables en Strapi. El retiro debe permanecer disponible y ser la opción principal.

### Experiencia y errores a resolver

- Antes del envío, mostrar un resumen editable con artículos, cantidades, precios, método de entrega, costo de envío y total final.
- Si el precio o stock cambia entre cargar el catálogo y confirmar, explicar qué cambió, actualizar el carrito y pedir aceptación antes de crear el pedido.
- Si Turnstile o la red falla, mantener carrito y datos escritos para que el comprador pueda reintentar.
- Si no hay resultados de búsqueda/filtros, mostrar un mensaje claro y una acción para limpiar filtros.
- Después de crear el pedido, explicar que queda pendiente, que debe enviar el mensaje desde WhatsApp y qué ocurrirá después; ofrecer copiar el resumen como alternativa.
- Informar de forma breve para qué se solicitan teléfono y dirección y que se usan para coordinar el pedido.

En Strapi, las categorías de producto serán contenido propio (por ejemplo, “Geles”) relacionado con los productos. Las carpetas/grupos del Content-Type Builder solo organizan los tipos de contenido en el panel; no son las categorías de productos de la tienda. [Content-Type Builder de Strapi](https://docs.strapi.io/cms/features/content-type-builder) · [Ejemplo oficial de categoría y relación](https://docs.strapi.io/cms/quick-start).

## 6. Dashboard

Acceso solo para el titular. La pantalla inicial será un resumen general, por defecto del mes calendario actual, con un selector de período. La tendencia mostrará el detalle diario del período mensual elegido. Como mínimo, debe mostrar:

- Ingresos por ventas entregadas, mostrando ventas brutas, reintegros y ventas netas, además del desglose entre productos y costo de entrega, con resumen mensual.
- Cantidad de pedidos entregados y ticket promedio bruto (ingresos brutos de pedidos entregados dividido por la cantidad de pedidos entregados).
- Pedidos por estado.
- Productos más vendidos, ordenados por unidades netas vendidas (unidades entregadas menos unidades devueltas).
- Tendencia diaria del mes elegido.
- Comparación con el período inmediatamente anterior de igual duración.
- Fechas del pedido, pago y entrega.
- Tablas paginadas para pedidos en proceso y ventas realizadas, con filtros por columna; cancelados se consultan aparte. Las tablas incluyen número/fecha de pedido, cliente, teléfono, entrega o retiro, productos/cantidades, total, pago, estado, notas y fecha acordada de entrega.
- Los cambios de estado solo se realizan desde el detalle del pedido, no directamente desde la tabla.
- El detalle del pedido se abre desde un botón en la tabla, en una ventana emergente. Incluye el historial con quién, cuándo y los valores anteriores/nuevos de lo que cambió (estado y campos editados), y una acción para abrir WhatsApp y contactar al cliente.
- Antes de marcar un pedido como pagado, el titular puede editar cantidades, modalidad/datos de entrega y notas. Si el pedido ya está confirmado, cualquier cambio de cantidades debe ajustar la reserva de stock.
- Las notas del pedido son internas y nunca se incluyen en el mensaje preparado para WhatsApp.
- Cancelar un pedido antes de entregarlo requiere motivo y libera el stock reservado. Si ya estaba pagado, el reintegro se realiza manualmente y la cancelación se completa en el sistema una vez efectuado.
- La devolución de un producto ya entregado se registra como operación separada, vinculada a la venta original. El producto solo vuelve al stock vendible después de recibirlo físicamente y confirmar que se puede revender; si no, se registra sin aumentar stock.
- El cambio de producto se registra como operación separada. Por defecto, descuenta del stock el producto de reemplazo y repone el producto devuelto solo si se recibe y es revendible. Se permite una excepción manual para no descontar el reemplazo, con observación obligatoria y registro de auditoría.
- La venta original y su historial no se borran al cancelar, devolver o cambiar productos.
- Los reportes muestran ventas brutas, reintegros y ventas netas. Cada reintegro conserva su fecha y se refleja en el período en que se realizó. El ranking de productos resta las unidades devueltas.
- Las tablas y reportes se pueden exportar a CSV y Excel. La exportación refleja los filtros activos y omite teléfono y dirección; esos datos solo aparecen en el detalle privado del pedido.
- Las tablas muestran 25 filas por defecto, con selector de 10 o 50 filas. Los pedidos en proceso se ordenan del más antiguo al más nuevo; las ventas entregadas, de la más nueva a la más antigua. Se ofrece buscador rápido y filtros por columna dentro de un panel.

## 7. Arquitectura propuesta

- **Frontend:** Next.js para la tienda y el dashboard.
- **Backend y CMS:** Strapi para administrar el catálogo y, mediante modelos y lógica de servidor personalizados, guardar pedidos, gestionar estados y entregar métricas.
- **Base de datos:** PostgreSQL administrado por Strapi para productos y pedidos.
- **Gestor de paquetes JavaScript:** pnpm para las dependencias y comandos del proyecto.
- **Contenedores:** Docker y Docker Compose para ejecutar Next.js, Strapi y PostgreSQL. PostgreSQL es un servicio/contenedor propio al que Strapi se conecta; no corre dentro de Strapi. Si se elige una base PostgreSQL administrada en producción, ese servicio quedaría fuera del Compose.
- **Administración de PostgreSQL:** no se agrega Adminer ni otro servicio de administración a Compose. La gestión habitual de productos y pedidos se hace desde Strapi. DBeaver queda como herramienta externa y opcional para inspecciones técnicas puntuales; no se editarán directamente las tablas administradas por Strapi.
- **Integración:** Next.js obtiene el catálogo publicado desde Strapi. Las credenciales de gestión y las operaciones privadas permanecen del lado servidor; no se publican secretos del CMS en el navegador.

Se decidió dejar Go fuera de esta primera versión. Strapi permite añadir rutas, controladores, servicios y permisos propios, por lo que puede alojar la lógica de pedidos; su panel también admite extensiones. [Personalización de Strapi](https://docs.strapi.io/cms/customization) · [Widgets del panel](https://docs.strapi.io/cms/admin-panel-customization/homepage).

Docker Compose incluirá inicialmente tres servicios: **Next.js, Strapi y PostgreSQL**, con persistencia para la base. Next.js admite despliegue en contenedores Docker. Strapi se conecta a PostgreSQL mediante parámetros de conexión y configuración de base; la documentación de Strapi no ofrece imágenes Docker oficiales, por lo que se crearán las imágenes desde los proyectos del propio repositorio en lugar de depender de una imagen comunitaria sin evaluar. [Base de datos de Strapi](https://docs.strapi.io/cms/configurations/database) · [Docker en Strapi](https://docs.strapi.io/cms/installation/docker) · [Despliegue de Next.js](https://nextjs.org/docs/app/getting-started/deploying).

La base no se expondrá públicamente. Si hace falta una inspección técnica, DBeaver puede conectarse con PostgreSQL y permite configurar conexiones protegidas mediante SSH, proxy o SSL. [Conexiones PostgreSQL en DBeaver](https://dbeaver.com/docs/dbeaver/Database-driver-PostgreSQL/).

Se decidió usar **Next.js** porque el titular ya lo conoce y puede combinar páginas renderizadas desde el servidor con componentes interactivos para carrito y dashboard. Next.js usa Server Components por defecto y permite reservar Client Components para interacción y APIs del navegador, como `localStorage`. [Server y Client Components de Next.js](https://nextjs.org/docs/app/getting-started/server-and-client-components).

Astro también es viable si se busca priorizar páginas de catálogo livianas y usar React solo en zonas interactivas (carrito y dashboard). Su modelo de “islas” envía JavaScript únicamente para componentes que lo necesitan, aunque ese modelo puede añadir decisiones de integración cuando varias partes de la app comparten estado. [Islas de Astro](https://docs.astro.build/en/concepts/islands/). Vue requeriría además adoptar Vue/Nuxt; dado que el titular ya conoce Next, no ofrece una ventaja clara para esta primera versión.

Astro y Vue/Nuxt quedan fuera de la decisión inicial; se podrán reevaluar si cambian las prioridades del proyecto.

## 8. Seguridad y privacidad

- No se almacenan datos de tarjetas ni se procesan pagos en la web.
- No se crean cuentas para compradores.
- Los datos personales se limitan a nombre, teléfono, correo electrónico y, si corresponde, dirección de entrega.
- El envío del pedido usa defensa anti-spam en capas: Turnstile en modo administrado al confirmar; validación del token exclusivamente del lado servidor; límites de frecuencia para crear pedidos; protección ante doble envío; y validación en el backend de cantidades, stock, precios y total. Un campo trampa puede complementar estas medidas. El secreto de Turnstile nunca se expone en el navegador.
- Turnstile es el servicio anti-bot elegido. La validación del token se hace en servidor antes de crear el pedido; los tokens expiran y son de un solo uso. [Validación de Turnstile](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).
- El titular pidió conservar el historial completo, incluidos datos personales. Por ello, la base de pedidos y sus copias de seguridad requieren acceso restringido y protección adecuada; los registros técnicos no deben copiar innecesariamente esos datos.
- El dashboard y la administración de Strapi requieren autenticación; producción debe usar HTTPS. Las credenciales y tokens se guardan como secretos del servidor. Las interfaces y API deben validar entradas y aplicar permisos mínimos.
- La configuración detallada de autenticación, recuperación de acceso, copias de seguridad y retención se debe definir antes de publicar.

### Base de seguridad para el MVP

- Mantener PostgreSQL en la red privada de Docker; no publicar su puerto en Internet. No instalar ni exponer un panel de administración de base de datos.
- Proteger Strapi Admin y el dashboard con autenticación real de un único administrador, HTTPS, cookies seguras y sesiones limitadas; no confiar en una URL difícil de adivinar como control de acceso.
- El navegador no recibe secretos de Strapi, PostgreSQL ni Turnstile. Las claves viven en variables/secretos del servidor y nunca se guardan en el repositorio.
- La API pública solo permite leer los campos del catálogo publicados. La creación y modificación de pedidos usa lógica de servidor que valida entrada, vuelve a consultar precios/stock y aplica permisos; no se habilita sin más el CRUD genérico de pedidos.
- Verificar Turnstile del lado servidor y combinarlo con límites de frecuencia, protección contra doble envío y límites de tamaño/formato de entrada.
- Registrar cambios del administrador (estado, stock, pagos, reintegros y edición) sin incluir credenciales ni datos personales innecesarios en logs.
- Proteger las copias de seguridad con acceso restringido y cifrado; documentar y ensayar una restauración antes de depender de ellas.
- Antes de publicar, mostrar una nota de privacidad clara sobre los datos solicitados y su conservación histórica; revisar autenticación, secretos, HTTPS, permisos públicos y respaldos en el entorno real.

## 9. Fuera de alcance inicial

- Pasarela de pago y confirmación automática de transferencias.
- Registro/inicio de sesión de compradores.
- Envíos nacionales; el alcance inicial es Neuquén capital y alrededores.
- Confirmación automática de que el comprador envió el mensaje de WhatsApp.

## 10. Pendiente para completar antes de publicar

1. Delimitar la zona centro de Neuquén y definir el costo fijo inicial; retiro sin cargo. Ambos parámetros serán editables en Strapi y la opción de entrega podrá activarse o desactivarse.
2. Cargar el teléfono de WhatsApp como secreto/configuración de servidor y acordar los campos del resumen prellenado.
3. Cargar las instrucciones de transferencia; el comprador enviará el comprobante en la conversación de WhatsApp.
4. Definir promociones y variantes reales del catálogo.
5. El umbral inicial de “Quedan pocas” es 2 unidades; convertirlo en parámetro configurable de Strapi.
6. Crear la cuenta única de administración y establecer el mecanismo seguro de recuperación.
7. Elegir alojamiento, despliegue, dominio/HTTPS y política de copias de seguridad; el subdominio de tienda ya está elegido.
8. Cargar fotos, textos y productos reales.
9. Definir vencimiento o revisión manual de pedidos pendientes abandonados/no enviados por WhatsApp.
10. Acordar el texto final de WhatsApp. Evitar incluir la dirección completa si el número de pedido permite consultarla en el panel privado.


## Actualización acordada e implementada — 4 de diciembre de 2026

Esta actualización reemplaza el requisito de escribir por WhatsApp para coordinar y amplía la confirmación de pedidos:

- El pedido pendiente avisa por correo al titular si el SMTP está configurado y habilitado. WhatsApp queda como opción del cliente para acelerar la coordinación; el titular puede iniciar el contacto usando el teléfono guardado.
- Se agregan los contenidos únicos **Datos bancarios del vendedor** y **Configuración del correo** en Strapi. El primero contiene los datos propios para recibir transferencias y el segundo host/relay, puerto, usuario, contraseña cifrada, modo SSL/TLS, remitente y destinatario de los avisos.
- El dashboard permite descuentos porcentuales o precio final por unidad, por renglón, antes de registrar el pago. Conserva el precio original y el historial de cambios; el servidor calcula todos los importes en centavos.
- Al confirmar, se valida la cuenta del vendedor, se ajusta el stock y se emite la confirmación de venta PDF con resumen, precios finales, entrega, total y datos bancarios del vendedor. Los datos usados se guardan como copia histórica. Los ajustes posteriores emiten versiones nuevas sin borrar archivos anteriores.
- Al verificar la acreditación y marcar pagado, se conserva la emisión del recibo de pago actual usando el precio final acordado.
- Los avisos SMTP fallidos se reintentan con una cola persistida; el pedido permanece guardado y el panel ofrece reintento manual.

Los detalles de configuración, despliegue y límites operativos están en README.md.


## Confirmación por correo al cliente — 5 de diciembre de 2026

- El formulario exige un correo válido para pedidos nuevos; se guarda junto al nombre y teléfono. Los pedidos anteriores siguen disponibles sin ese dato.
- Verificado con una prueba del controlador: al crear el pedido pendiente se envía el aviso al titular, antes de confirmar y sin depender de que el cliente escriba por WhatsApp. Incluye el correo del cliente.
- Al confirmar desde el dashboard se genera el PDF y se envía automáticamente al cliente como adjunto, usando el SMTP existente. El envío no bloquea la confirmación ni revierte stock si falla.
- Las revisiones de precios o datos bancarios emiten una nueva versión y vuelven a enviarla al cliente. Se adjunta el archivo exacto guardado y las notas internas quedan fuera del correo.
- El correo al cliente tiene estado, fecha, reintentos persistidos y botón de reintento propios; el aviso al titular conserva su seguimiento independiente. El panel actualiza el estado mientras está pendiente. Un envío viejo no marca una versión nueva como enviada.
- Las pruebas usan SMTP simulado y archivos temporales, sin correos reales ni cambios en datos de producción.


## Resumen inicial, recibo por correo y comprobantes bancarios — 5 de diciembre de 2026

- El cliente recibe tres correos según el avance del pedido: resumen inicial al crearlo, confirmación PDF con datos bancarios al confirmar y recibo PDF después de verificar la transferencia. Cada envío conserva sus estados, fecha y reintentos independientes del aviso al titular.
- El resumen inicial usa una copia de los importes originales, incluso si debe reintentarse después de editar precios. El recibo confirma el pago y mantiene separado el estado de entrega.
- La confirmación PDF pide el comprobante bancario en formato PDF por WhatsApp, con número de pedido y teléfono de la tienda cuando está configurado.
- El titular archiva manualmente el PDF recibido por WhatsApp desde el detalle privado. Se guarda el original, su huella SHA-256, fecha, responsable, pedido, confirmación e importe vigentes. No duplica un mismo archivo dentro del pedido ni permite reemplazar o borrar originales desde la app.
- Se registran la incorporación, las descargas y los comprobantes existentes al verificar el pago. Archivar un PDF no acredita por sí mismo el pago. El banco se verifica manualmente.
- Los originales se guardan fuera del directorio público, en un volumen nuevo `cms_payment_proofs`. Hay que actualizar Compose en la VPS y respaldar también ese volumen. Nginx debe permitir cargas de al menos 6 MB para los PDFs admitidos de hasta 5 MB.
- Mejoras para analizar con el titular: referencia bancaria e importe transferido por comprobante, aviso si el mismo comprobante ya figura en otro pedido, y decidir si se debe exigir un archivo antes de marcar el pago. No se agregó esa obligación al flujo actual.


## PWA instalable básica — 5 de diciembre de 2026

- Se conserva Next.js/Strapi y se agrega instalación con manifiesto, íconos PNG derivados del logo actual y soporte para la pantalla de inicio de iOS. La app abre el catálogo; el panel mantiene su autenticación.
- Un service worker se genera en cada build de producción y solo guarda íconos públicos y una pantalla neutra sin conexión. Los pedidos, stock, pagos, APIs, documentos y dashboard requieren conexión y no entran en ese caché.
- Se ofrece «Actualizar / Más tarde». No se recarga una pestaña sin aceptar, aunque otra ya haya actualizado; se conservan sus campos abiertos.
- Se verificaron diez pruebas automatizadas, TypeScript y compilación local con Webpack. En el navegador se comprobó el fallback real deteniendo el servidor, la visualización móvil y la actualización desde dos pestañas conservando lo escrito en la otra. La instalación final en dispositivos se valida tras desplegar por HTTPS.
- Esta etapa requiere actualizar la imagen web; no agrega variables ni cambios de base de datos. Las notificaciones push quedan para una etapa posterior.
