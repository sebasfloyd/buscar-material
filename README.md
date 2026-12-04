# Buscar material

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/busqueda-oscuro.jpg">
  <img src="docs/busqueda-claro.jpg" alt="Búsqueda de "niguiris de salmón": arriba las coincidencias, abajo las relacionadas">
</picture>

Un buscador de fotos y videos que corre en tu compu. Escribís lo que buscás ("niguiris de salmón sobre fondo negro") y aparece al instante, aunque los archivos se llamen `IMG_4203.jpg`.

- **No sube nada a internet.** Un modelo de visión mira tus carpetas una vez, en tu compu, y arma un índice local.
- **También en Google Drive, sin descargar nada.** Conectás tu cuenta (solo lectura) y busca en una carpeta o unidad compartida de Drive. En la compu quedan solo miniaturas chicas: los originales no se bajan ni ocupan el disco, y no hace falta Google Drive para escritorio.
- **Buscar no gasta tokens.** La Mente solo instala y abre; después buscás vos en una ventana del navegador.
- **Los originales no se tocan.** El buscador solo lee. No mueve, no renombra, no borra y no escribe nada dentro de tus carpetas de material.
- Sirve también para marcar qué fotos ya se usaron, ponerles etiquetas y encontrar repetidas.
- **En equipo.** Las etiquetas, las marcas de "ya usada" (con quién y cuándo) y una lista acordada de etiquetas se pueden compartir entre las compus del equipo, sin servidor ni cuentas nuevas.

## Qué pide

- Mac o Windows, con la app de la Mente (o Claude Code).
- Unos 650 MB libres y conexión a internet solo la primera vez (baja unos 600 MB).
- Las carpetas con el material, en la compu, en un disco externo o en Google Drive.

## Cómo se instala

Abrí la Mente y pegá esto en el chat:

> Instalá el buscador de material desde este repositorio: https://github.com/sebasfloyd/buscar-material. Seguí su INSTALAR.md.

Si preferís no usar git, bajá el zip desde el botón verde **Code → Download ZIP** de esta página, arrastralo al chat y escribí:

> Instalá esta skill.

La Mente te va a avisar cuánto tarda, te va a preguntar qué carpeta querés indexar y te va a dejar en el Escritorio un acceso directo, **Buscar material**, para abrir el buscador cuando quieras.

## Cómo se usa

1. Doble clic en **Buscar material** (o pedile a la Mente "abrí el buscador").
2. Escribí lo que buscás, en español.
3. Flechas para moverte, barra espaciadora para ver en grande, Enter para abrir el archivo (si está en Drive, se abre en Drive).

El buscador queda prendido y arranca solo al entrar a la compu, sin abrir nada: una pestaña abierta de otro día sigue andando. Sin uso ocupa muy poca memoria. Si no querés que arranque solo, pedile a la Mente "que el buscador no arranque solo".

La guía completa, con capturas, está en `guia.pdf`.

| Al abrir | Barra espaciadora: ver en grande |
| --- | --- |
| <picture>  <source media="(prefers-color-scheme: dark)" srcset="docs/inicio-oscuro.jpg">  <img src="docs/inicio-claro.jpg" alt="Pantalla inicial con la barra de búsqueda e ideas sacadas del propio material"></picture> | <picture>  <source media="(prefers-color-scheme: dark)" srcset="docs/vista-oscuro.jpg">  <img src="docs/vista-claro.jpg" alt="Vista en grande de una foto, con su carpeta, etiquetas y acciones"></picture> |

<sub>Las fotos de las capturas son de dominio público, de Wikimedia Commons.</sub>

## Material en Google Drive

Pegá en el chat de la Mente:

> Conectá el buscador a Google Drive y sumá esta carpeta: <enlace de la carpeta>.

Se abre el navegador para que elijas tu cuenta y des permiso de solo lectura (puede aparecer un aviso de que Google no verificó la app: "Configuración avanzada" y "Ir a Buscar material"). El buscador baja solo las miniaturas que arma Drive. Si habías instalado Google Drive para escritorio solo para esto, ya no hace falta.

## Compartir las etiquetas con el equipo

Si varias personas trabajan con el mismo material, cada una en su compu, lo que una etiqueta o marca como usado le puede llegar a las demás. Así nadie repite una foto y todas usan las mismas etiquetas.

No hace falta ningún servidor: el buscador guarda esos datos en una carpeta dentro de la Mente compartida del equipo, y viajan cuando la Mente se comparte y se actualiza (no es al instante). Para activarlo, cada persona pega esto en el chat de su Mente:

> Compartí las etiquetas del buscador de material con el equipo.

Cómo funciona por dentro: cada compu escribe un archivo propio, con una línea por cambio (`eventos/<compu>.jsonl`). Como nadie escribe el archivo de otra, dos personas pueden etiquetar a la vez sin que se pisen ni aparezcan conflictos. Si las dos etiquetan la misma foto, quedan las etiquetas de las dos. Las fotos se reconocen por su contenido, no por su ruta, así que no importa dónde tenga cada una el material.

La **lista acordada** es el vocabulario del equipo: al etiquetar se sugieren primero esas, y las que no están en la lista se ven como "sueltas". No prohíbe etiquetas nuevas.

## Cómo se actualiza

Solo. Una vez por día el buscador mira si hay una versión nueva y, si está instalado con git, la trae cuando nadie lo está usando. La ventana avisa "Se actualizó a la …". El índice, las etiquetas y los cambios hechos a mano no se pierden. Para apagarlo: `buscar actualizar auto no`.

Si la skill está copiada dentro del repositorio de la Mente del equipo, el buscador avisa y la primera Mente que lo ve la trae para todos con un PR. Las notas propias del equipo van en `NOTAS_DEL_EQUIPO.md`, dentro de la carpeta de la skill: ninguna actualización lo pisa.

A mano, en el chat de la Mente: "Actualizá el buscador de material." Los cambios de cada versión están en `CHANGELOG.md`.

## Licencia

Libre, con licencia MIT (ver `LICENSE`): se puede usar, copiar, modificar y compartir. Hecho por Ruptive AI.

Usa componentes de terceros con sus propias licencias, que se descargan al prepararlo (entre otros: Transformers.js y el modelo SigLIP 2, Apache 2.0; sharp, Apache 2.0; ExifTool; ag-psd, MIT; heic-decode, ISC).
