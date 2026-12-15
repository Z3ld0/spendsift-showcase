# SpendSift

Detector de fugas de gastos de Yediel Cojuc. Gratis, sin cuenta y con análisis local en inglés de Canadá, español de México y francés de Canadá.

La [ficha para el catálogo](catalog.json) incluye los textos en los tres idiomas, la ruta y el icono. Este proyecto es independiente del portafolio.

## Recorrido

En el resumen de gastos, «Ver cómo funciona» abre un ejemplo en la moneda seleccionada. La guía usa movimientos ficticios y deja intacta la sesión. También se puede abrir desde Ayuda.

| Paso | Escritorio | Móvil de 390 px |
| --- | --- | --- |
| Abrir un hallazgo | Hallazgo | Piste |
| Ver qué pedidos forman el total | Cargos | Débits |
| Ajustar y confirmar el recorte | Recorte | Réduction |
| Interpretar la meta y usar datos propios | Resultado | Résultat |

También hay capturas de la guía en español en móvil, la vista en inglés, los cargos en francés y el pie de página móvil.

## Seguimiento de cargos

Desde un hallazgo puedes revisar una renovación o cambiar de plan. Selecciona el cargo de referencia. Descartar el hallazgo cambia su estado y conserva los movimientos originales.

SpendSift solo propone una fecha estimada cuando el motor detecta un patrón mensual o semanal de confianza alta en varios meses. El cálculo parte del último cargo observado. Puedes editar o confirmar la fecha. Si faltan datos se deja en blanco.

El ahorro potencial y el registrado se comparan por moneda y periodo. El importe máximo es el cargo neto después de devoluciones. Si cancelaste o redujiste un gasto, ingresa el importe que ahorraste. Si lo mantuviste, el resultado es cero. Sin una respuesta, el resultado queda pendiente. Estos datos provienen de la persona que los registra. El plan de cuatro semanas se calcula por separado.

Cada cargo tiene un seguimiento. Cambiar la acción desde otro hallazgo actualiza ese mismo registro. El CSV de Seguimiento incluye una fila por registro con moneda, periodo, fecha y resultado. Si una devolución deja el saldo por debajo de un importe registrado, se excluye el registro de los totales hasta revisarlo.

El recordatorio opcional usa la zona horaria del dispositivo. Descarga el archivo `.ics` y agrega el evento a tu calendario. Contiene un título neutro, la hora y un enlace a la ruta de la app sin datos del cargo. La alarma está desactivada de inicio. Editar o eliminar el borrador no modifica eventos ya importados. El calendario gestiona la alarma.

## Comprobar en el siguiente estado de cuenta

En Seguimiento, abre la comparación y carga el nuevo CSV. Si los cargos originales ya no están abiertos, vuelve a vincular el estado anterior. Cada archivo se procesa en el dispositivo. La comparación se descarta al cerrarla y deja intactos los movimientos de la sesión.

Confirma el intervalo que cubre el estado. Las fechas de las transacciones solo sugieren los límites. Elige el periodo esperado y el cargo que corresponde al mismo comercio y servicio. Se comparan semanas de lunes a domingo, meses o años calendario. Si el seguimiento era de una sola vez, primero hay que elegir un periodo. Puedes indicar un periodo posterior para buscar un cargo que reapareció.

| Resultado | Cómo interpretarlo |
| --- | --- |
| Bajó | El cargo nuevo antes de devoluciones es menor que el neto del anterior. Se muestra la diferencia. |
| Volvió a aparecer | El cargo confirmado iguala o supera el neto anterior. |
| No apareció durante el periodo esperado | Confirmaste la ausencia en un periodo completo y con la moneda correspondiente. Esto no demuestra cancelación ni ahorro. |
| Datos insuficientes | Revisa la cobertura, la moneda, las devoluciones y las coincidencias pendientes o compartidas. |

El análisis mantiene separadas las monedas. Si cambia el nombre, confirma el comercio. Asignar el mismo cargo nuevo a dos seguimientos deja ambos pendientes. Cargar otro CSV reemplaza la comparación. Ningún resultado modifica el ahorro registrado ni el plan.

## Respaldo sin conexión

En Respaldo, elige las reglas y los seguimientos, crea una contraseña y descarga el archivo `.spendsift`. La versión 1 usa Web Crypto con AES-256-GCM, un vector aleatorio de 96 bits, una etiqueta de 128 bits y PBKDF2-HMAC-SHA-256 con sal aleatoria de 128 bits y 600 000 iteraciones. La cabecera se autentica con el contenido. Guarda la contraseña por separado. SpendSift no puede recuperarla.

El archivo cifrado incluye los seguimientos seleccionados y reglas con categoría, alias personalizado y huella SHA-256 del patrón normalizado. Se omiten los alias automáticos y los que copian conceptos completos. Las reglas restauradas reconocen el patrón por su huella. Puedes sustituirlo, pero no recuperar su texto. Quedan fuera los CSV, filas, conceptos bancarios, comparaciones y seguimientos de ejemplo.

Para restaurar, selecciona el archivo, ingresa la contraseña y revisa las secciones incluidas. Solo la confirmación reemplaza esas secciones en memoria. Los ajustes y registros guardados en el dispositivo quedan intactos. La restauración no activa el almacenamiento local. Carga el estado anterior para volver a ver la evidencia.

## Integración estática

Con Node.js 22.21.1 y npm, `npm ci` instala las dependencias y `npm run build` genera `dist/`. La base predeterminada es `/herramientas/spendsift/`. Para otra ruta, define `SPENDSIFT_BASE` con una subcarpeta absoluta que termine en `/` antes de compilar. La ruta del manifiesto determina el alcance, el inicio, el identificador y la caché del service worker. Cambiar de idioma conserva el identificador.

La carpeta `dist/` se sirve íntegra por HTTPS en la ruta elegida. El servidor debe devolver `index.html` en esa ruta, archivos JavaScript con tipo JavaScript y `.webmanifest` como `application/manifest+json`. Conviene revalidar `sw.js`, `index.html` y los manifiestos en cada solicitud. Los recursos de `assets/` llevan un hash de contenido. No se necesita servidor de aplicación ni configuración de cuentas.

Después de la primera preparación, el service worker sirve únicamente los archivos estáticos enumerados durante la compilación. Cuando una versión nueva termina de descargarse, SpendSift ofrece recargar o esperar. Recargar borra los datos de la sesión. Cada pestaña decide cuándo recargar.

## Análisis y privacidad

La app inicia con operaciones ficticias en CAD. La primera carga propia las reemplaza. Un archivo con varias monedas genera totales independientes. La conversión requiere tipo de cambio, fecha y origen. Cada movimiento se redondea a la unidad menor de destino, con los empates hacia arriba en magnitud. El historial de conversión se conserva en la sesión.

El catálogo local procede de [SIX, lista 1 de ISO 4217](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml). La versión y los decimales están en [iso4217.json](src/iso4217.json). Se conservan códigos monetarios con unidad menor numérica y se excluyen los identificados como fondos. Los nombres se traducen con Intl.DisplayNames y equivalencias locales para navegadores con catálogos anteriores.

El análisis agrupa comercios y compara cargos dentro de cada moneda. Los gastos pequeños se sitúan bajo el primer cuartil de los importes de su moneda. Los cargos idénticos del mismo día se señalan para revisión y permanecen en el total. Una devolución reduce el gasto únicamente cuando existe un cargo compatible sin ambigüedad. Las sugerencias son hipótesis. Los recortes elegidos se distribuyen por fecha entre los cargos de respaldo y los que coinciden toman el mayor recorte por cargo.

Al recargar o cerrar se pierden las entradas, los archivos, las reglas, el plan y los seguimientos temporales. El idioma se guarda cuando se elige. Si no hay preferencia, se usa el primer idioma compatible del navegador y, en su defecto, inglés de Canadá. El CSV de hallazgos se genera a petición, con importes decimales sin agrupación, código ISO, fechas y referencias a cargos. Los conceptos originales quedan fuera salvo elección expresa.

La casilla de almacenamiento es opcional por seguimiento. `spendsift.followups.v1` conserva la acción, la fecha y su estado, los importes, moneda, periodo, resultado y una huella SHA-256 del cargo con el ordinal de compras idénticas. Los registros locales no están cifrados. El archivo, los conceptos y las filas originales quedan en memoria. Para recuperar la evidencia de un registro guardado tras recargar, vuelve a importar los mismos movimientos. Seguimiento permite exportar y borrar estos registros aunque el archivo ya no esté abierto. El borrado conserva los ajustes y los movimientos de la sesión. Los seguimientos de ejemplo se mantienen separados y son temporales.

## Verificación

`npm run typecheck`, `npm run lint` y `npm test` validan el código y el motor. Las pruebas de navegador usan Chromium y WebKit de Playwright con la compilación servida por `npm run preview`. Aceptan `APP_URL` y usan por defecto `http://localhost:4176/herramientas/spendsift/`.

- `npm run test:app` comprueba importación, monedas, recortes, exportación, privacidad y el cambio de año local sin conexión.
- `npm run test:followup` prueba el seguimiento offline en los tres idiomas, la integridad del archivo, la devolución parcial, las fechas, el calendario, las acciones sobre un cargo compartido, el consentimiento y el borrado selectivo.
- `npm run test:statement` compara estados ficticios sin conexión en los tres idiomas. Descifra la descarga para comprobar las exclusiones y prueba contraseña incorrecta, archivo alterado, contenido inválido, cancelación, reemplazo parcial y recuperación tras recargar.
- `npm run test:guide` recorre la guía sin conexión, cambia de idioma y verifica que se conservan los datos y filtros.
- `npm run test:pwa` comprueba el alcance, la caché, el aviso de actualización y la activación de una versión nueva. La prueba simula el evento de instalación de Android. Las vistas móviles se prueban en emulación.
