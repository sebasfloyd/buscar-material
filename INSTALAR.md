# Instalar el buscador de material

Instrucciones para Claude (la Mente). Seguilas en orden. La persona no usa la terminal: todo lo corrés vos y le contás en una o dos líneas qué está pasando.

## 1. Dónde va

La skill va en `.claude/skills/buscar-material/` dentro de la carpeta de la Mente (la carpeta de trabajo actual). Si esa carpeta ya existe y adentro hay un `SKILL.md`, es una actualización: andá al paso 6. Si existe pero está vacía o a medias, borrala y seguí acá.

- **Desde el repositorio** (te pasaron una dirección de GitHub):
  `git clone <dirección> ".claude/skills/buscar-material"`
  Si falla por permisos, decile a la persona que pida acceso al repositorio o el archivo zip, y frená.
- **Desde un zip** (te arrastraron `buscar-material.zip`): descomprimilo dentro de `.claude/skills/buscar-material/`. Tiene que quedar `SKILL.md` directamente en esa carpeta, no en una subcarpeta. El zip que se baja de GitHub trae todo dentro de una subcarpeta `buscar-material-main`: después de descomprimir, mové su contenido un nivel arriba y borrá la subcarpeta vacía.
  - Mac: `mkdir -p .claude/skills/buscar-material && unzip -o "<zip>" -d .claude/skills/buscar-material`
  - Windows (PowerShell): `Expand-Archive -Force "<zip>" ".claude\skills\buscar-material"`

Si la carpeta de la Mente es un repositorio git compartido por el equipo, la skill instalada desde zip se puede subir con el resto para que todos la tengan. Instalada con `git clone` queda como un repositorio aparte: no la agregues al de la Mente.

## 2. Preparar (una sola vez por compu)

Decile antes: "Voy a bajar unos 600 MB y tarda entre 1 y 10 minutos según tu conexión. Ocupa unos 650 MB. Es una sola vez".

- Mac: `sh ".claude/skills/buscar-material/buscar.sh" preparar`
- Windows: `".claude\skills\buscar-material\buscar.cmd" preparar`

El lanzador encuentra Node solo. Si dice que no hay Node, pedile a la persona que instale la versión LTS desde https://nodejs.org, que reinicie la Mente, y volvé a correrlo. Si se corta la conexión, corré `preparar` de nuevo: retoma.

Al terminar deja en el Escritorio el acceso directo **Buscar material** y lo deja para que arranque solo al iniciar sesión, sin abrir el navegador. Contáselo, y que en Mac puede aparecer un aviso de "ítem en segundo plano agregado": es esto. Si no lo quiere, `buscar inicio quitar`.

En todo lo que sigue, `buscar <algo>` quiere decir ese mismo lanzador con otro comando: en Mac `sh ".claude/skills/buscar-material/buscar.sh" <algo>`, en Windows `".claude\skills\buscar-material\buscar.cmd" <algo>`.

## 3. Qué carpeta indexar

Preguntá: "¿Dónde están las fotos y los videos: en Google Drive, o en una carpeta de la compu o un disco externo?".

### Si están en Google Drive

No hace falta Google Drive para escritorio ni bajar nada: el buscador mira Drive directo y en la compu guarda solo miniaturas chicas (unos 20 KB por foto). Los originales no se descargan ni ocupan lugar.

1. Decile: "Se va a abrir el navegador. Elegí la cuenta de Google que tiene el material y aceptá el permiso para ver tus archivos de Drive. Solo puede ver: no cambia ni borra nada. Puede aparecer un aviso de que Google no verificó la app: tocá Configuración avanzada y después Ir a Buscar material". Después:
   ```
   buscar drive conectar
   ```
   Espera hasta que la persona acepte (como mucho 5 minutos) y devuelve la cuenta conectada. Si el navegador no se abre solo, el comando muestra un enlace: pasáselo.
2. Pedile el enlace de la carpeta de Drive con el material (en Drive: clic derecho en la carpeta, Compartir, Copiar enlace). Puede ser una unidad compartida. Con eso:
   ```
   buscar biblioteca agregar drive --carpeta "<enlace>" --nombre "<nombre corto>"
   buscar estado
   ```
   Lo demás es igual que con una carpeta de la compu (abajo). Indexa entre 2 y 6 archivos por segundo, según la conexión.
3. Si había instalado Google Drive para escritorio solo para esto, contale que ya no hace falta y ofrecé desinstalarlo para recuperar el espacio. Antes:
   - Si esa compu ya tenía indexada la carpeta de Drive para escritorio como biblioteca, pasá sus etiquetas a la nueva y recién ahí quitala: `buscar etiquetas pasar "<biblioteca de antes>" "<nombre corto>"` y `buscar biblioteca quitar "<biblioteca de antes>"`.
   - Preguntale si usa Drive para escritorio para otra cosa (otras carpetas, sincronizar el Escritorio). Si lo usa, no lo desinstales: alcanza con que en sus preferencias deje la carpeta en "Transmitir archivos" para que no ocupe el disco.
   - Con su OK: en Mac, cerrá la app (`osascript -e 'quit app "Google Drive"'`) y mové `/Applications/Google Drive.app` a la Papelera; en Windows, pedile que lo desinstale desde Configuración > Aplicaciones (necesita sus permisos). Los archivos siguen en Drive: no se pierde nada.

### Si están en la compu o en un disco

Con la carpeta que te diga (si es un disco externo, que lo conecte):

```
buscar biblioteca agregar "<carpeta>" --nombre "<nombre corto>"
buscar estado
```

El indexado arranca solo al agregar la carpeta. `estado` devuelve cuántos archivos encontró (`indexado.total`) y cuántos lleva (`indexado.hechas`). Con ese total decile cuánto falta: entre 4 y 8 fotos por segundo en una Mac reciente, así que 10.000 fotos son entre 20 y 40 minutos. Decile también que puede ir buscando mientras tanto y que los originales no se tocan.

Para esperar a que termine: `buscar indexar` (va mostrando el avance y al final devuelve el resumen). Si son muchas fotos, corrélo en segundo plano si tu entorno lo permite, o volvé a mirar `buscar estado` cada tanto.

## 4. Clientes

Corré `buscar cliente`. Mostrale los nombres que salieron (son las subcarpetas de primer nivel) y preguntá si esos son sus clientes. Si no, corregí con `buscar cliente asignar "<carpeta>" "<Cliente>"` las que te diga. En una biblioteca de Drive la carpeta se escribe con el nombre de la biblioteca adelante: `buscar cliente asignar "<biblioteca>/<subcarpeta>" "<Cliente>"`.

## 5. Abrir y mostrar

`buscar abrir`. Comprobá que anda con una búsqueda de algo que seguro tenga, por ejemplo `buscar buscar "comida" --n 3` (tiene que devolver rutas). Después contale, corto:
- Para abrirlo de nuevo: doble clic en **Buscar material**, en el Escritorio. No hace falta pasar por la Mente. Queda prendido y arranca solo al entrar a la compu, así que una pestaña abierta de otro día sigue andando; sin uso ocupa muy poca memoria.
- Escribe lo que busca en español. Barra espaciadora para ver en grande, Enter para abrir (si está en Drive, se abre en Drive).
- `T` para etiquetar y `U` para marcar una foto como ya usada.
- La guía con capturas está en `guia.pdf`, dentro de la carpeta de la skill. Ofrecé abrírsela.

## 6. Actualizar

Desde la 4.1.0 se actualiza solo una vez por día si está instalado con git (`buscar actualizar auto no` lo apaga). Si la skill está copiada dentro del repositorio de la Mente del equipo, solo avisa y la trae una Mente con un PR (SKILL.md, "Versión nueva"). Las notas propias del equipo van en `NOTAS_DEL_EQUIPO.md`, dentro de la carpeta de la skill: ninguna actualización lo pisa.

`buscar actualizar`. Contale qué cambió con lo que devuelve. Si viene de una versión anterior a la 4.0.0 y el material está en Google Drive, seguí el paso 3 ("Si están en Google Drive").

Si responde que se instaló desde un zip, hace falta el zip de la versión nueva (se lo pasa quien le dio el buscador). Con ese archivo:

1. `buscar cerrar`
2. Descomprimilo encima, igual que en el paso 1.
3. `buscar preparar`
4. `buscar abrir`

Si la copia tiene cambios hechos a mano, `actualizar` (desde la 4.0.0) los guarda, actualiza y los vuelve a aplicar; si chocan, deja andando la versión nueva y dice en `cambiosLocales` dónde quedaron (una rama `respaldo-<fecha>` o un stash de git). Las versiones anteriores a la 4.0.0 no hacían esto: si `actualizar` responde "No pude traer la versión nueva… No se cambió nada" por cambios locales, hacelo a mano sin perder nada: `git -C "<skill>" branch respaldo-<fecha>`, `git -C "<skill>" stash push -u -m "cambios <fecha>"`, `git -C "<skill>" fetch`, `git -C "<skill>" reset --hard origin/main` y `git -C "<skill>" stash apply`; si el stash choca, dejá la versión nueva y contale dónde quedaron sus cambios. Después corré `buscar actualizar` otra vez para que reinicie el buscador.

En los dos casos el índice y las etiquetas no se pierden: viven en `~/.mente-ai/buscar-material/`, fuera de la skill. `buscar version` dice cuál quedó instalada.

## 7. Etiquetas compartidas por el equipo (solo si la Mente se comparte)

Primero fijate si corresponde: `git -C . rev-parse --is-inside-work-tree` dice si la carpeta de la Mente es un repositorio; si lo es, preguntale a la persona si lo comparte con su equipo y si las demás también usan el buscador. Si no, salteá este paso.

Por defecto las etiquetas, las marcas de "ya usada" y los clientes quedan en cada compu. Para que sean de todas, **en cada compu** se corre una vez, con la misma carpeta dentro de la Mente:

```
buscar etiquetas compartir "<carpeta de la Mente>/material/etiquetas" --autor "<nombre de la persona>"
```

Preguntale con qué nombre quiere figurar (es lo que ven las demás en "usada por"). Si la Mente ya tiene una carpeta de etiquetas compartida de antes, usá esa misma.

Después compartí la Mente (el botón "Compartir", o el commit y push de siempre) para que la carpeta le llegue al resto. Adentro queda una subcarpeta `eventos` con un archivo por compu. Como cada compu escribe solo el suyo, git no marca conflictos aunque dos personas etiqueten a la vez.

No pierde lo que cada una ya había etiquetado: se suma a lo compartido. Desde ahí los cambios viajan cada vez que la Mente se comparte y se actualiza, y el buscador los toma solo. `buscar etiquetas estado` muestra quiénes escribieron y cuándo llegó lo último.

Cada foto se reconoce por su contenido y cada biblioteca por sus subcarpetas, así que no importa que en cada compu el material esté en otra ruta, otro disco u otro nombre.

Para terminar, ofrecé armar la lista de etiquetas del equipo: `buscar etiquetas lista agregar "aprobada,carta verano"`. Los detalles están en el punto 6 de `SKILL.md`.
