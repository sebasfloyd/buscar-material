# Cambios

## 4.1.0 · diciembre 2026
- Se actualiza solo: el buscador abierto mira una vez por día si hay una versión nueva y, si está instalado con git, la trae cuando nadie lo está usando, sin perder cambios hechos a mano. Vuelve a abrir en el mismo puerto y la ventana avisa "Se actualizó a la …". Se apaga con `actualizar auto no`.
- Si la skill está copiada dentro del repositorio del equipo (la Mente), no cambia archivos en cada compu: avisa que hay una versión nueva y la primera Mente que lo ve la trae en una rama con PR, con `actualizar --desde-zip`. Cuando el cambio llega a cada compu, el buscador se reabre solo con la versión nueva.
- `NOTAS_DEL_EQUIPO.md`: notas propias del equipo dentro de la carpeta de la skill. La Mente las lee primero y ninguna actualización las trae ni las pisa.
- `version` dice cómo está instalado, si se actualiza solo y si hay una versión nueva.

## 4.0.0 · diciembre 2026
- Busca en Google Drive sin bajar los archivos a la compu. Ya no hace falta Google Drive para escritorio ni ocupar el disco con los originales.
- Comandos nuevos: `drive conectar` (se elige la cuenta de Google en el navegador y se da permiso de solo lectura), `drive estado` y `drive desconectar`.
- `biblioteca agregar drive --carpeta "<enlace>"` suma una carpeta de Drive o una unidad compartida. En la ventana también se puede pegar el enlace en "Escribir la ruta".
- De cada archivo de Drive baja solo la miniatura que arma Drive, la mira y guarda la miniatura chica de siempre. Los cambios en Drive se detectan solos y solo se vuelve a mirar lo que cambió.
- La vista grande muestra una miniatura grande de Drive. Los videos se reproducen de a pedazos, sin guardarse. Enter abre el archivo en Drive; "Exportar copias" sí baja el original, solo de lo que se elija.
- Etiquetas, "ya usada" y clientes por carpeta funcionan igual en Drive y viajan entre las compus del equipo.
- Los videos de Drive se buscan por su miniatura (un cuadro), no por todo lo que muestran.
- `actualizar` ya no se traba ni pierde nada si alguien cambió a mano archivos de la skill: los guarda, actualiza y los vuelve a aplicar. Si chocan con la versión nueva, queda andando la nueva y avisa dónde quedaron los cambios.
- Si lo que se escribe en la búsqueda es exactamente una etiqueta (sin importar tildes ni mayúsculas), por ejemplo el nombre de una pieza, se muestra solo lo etiquetado así. Idea del equipo de NOA.
- `etiquetas pasar` copia etiquetas y marcas de usada de una biblioteca a otra con el mismo material (por ejemplo, de la copia de Drive para escritorio a la de Drive).

## 3.2.1 · diciembre 2026
- La Mente reconoce el buscador aunque lo nombren distinto ("el buscador de Fabric", "el que hizo Maggie") en vez de buscarlo en los chats o en Drive.
- Si en esa compu todavía no está instalado, lo dice y ofrece instalarlo, en vez de decir que no existe.

## 3.2.0 · diciembre 2026
- El buscador ya no se cierra a los 30 minutos sin uso: queda prendido y una pestaña abierta de otro día sigue andando. Sin uso suelta el modelo de la memoria (queda en unos 30 MB) y lo vuelve a cargar solo en la búsqueda siguiente.
- El modelo de texto corre en un proceso aparte, como el de visión, para que al soltarlo la memoria vuelva entera al sistema.
- Arranca solo al iniciar sesión, sin abrir el navegador: en Mac con un LaunchAgent del usuario, en Windows desde la carpeta Inicio. Sin permisos de administrador. Lo deja `preparar` (y `actualizar` a quien ya lo tenía).
- Comandos nuevos: `inicio` (`inicio quitar` para que no arranque solo, `inicio poner` para volver) y `desinstalar`.
- Si el buscador se cerró, la página abierta lo avisa ("Abrilo con doble clic en Buscar material") y vuelve a andar sola cuando se abre.
- `actualizar` reinicia el buscador abierto con la versión nueva, en el mismo puerto.
- `cerrar` espera a que el buscador termine del todo, así abrirlo justo después no termina en otro puerto.

## 3.1.0 · noviembre 2026
- Etiquetas compartidas entre las compus del equipo: lo que una persona etiqueta, marca como "ya usada" o asigna a un cliente les llega a las demás por una carpeta de la Mente compartida. Sin servidor ni cuentas nuevas.
- Dos personas pueden etiquetar a la vez sin conflictos de git: cada compu escribe su propio archivo.
- La marca de "ya usada" muestra quién la puso y cuándo.
- Lista acordada de etiquetas del equipo: se sugieren primero al etiquetar y se distinguen de las sueltas. No prohíbe etiquetas nuevas.
- Comandos nuevos: `etiquetas compartir`, `etiquetas estado`, `etiquetas autor` y `etiquetas lista`. `etiquetas ubicacion` sigue funcionando.
- Las etiquetas que ya había se pasan solas al formato nuevo, sin perder nada.

## 3.0.1 · noviembre 2026
- Windows: la preparación de la primera vez ya no falla al cargar el modelo recién descargado.
- El buscador pasa a ser libre, con licencia MIT.

## 3.0.0 · noviembre 2026
- Las búsquedas amplias ("comida" en una biblioteca de comida) ya muestran como coincidencia todo lo que corresponde.
- Palabras de acá (mozo, medialunas, gaseosa, pileta) se buscan también con el nombre que usan otros países.
- Buscar sigue fluido mientras indexa: el modelo de visión corre en un proceso aparte.
- Las reglas de cliente por carpeta reconocen la misma biblioteca en otra compu aunque tenga otro nombre o esté en otra ruta.
- Acceso directo "Buscar material" en el Escritorio, para abrir el buscador sin pasar por la Mente.
- Comando `actualizar`.
- Guía para el equipo en `guia.pdf`.

## 2.0.0 · noviembre 2026
- Resultados separados en "coincidencias" y "relacionadas".
- Etiquetas, marca de "ya usada" y cliente por carpeta, guardados en archivos que se pueden compartir por git.
- El color de fondo pedido ("sobre fondo negro") ordena los resultados.
- Descarga inicial más liviana e indexado más rápido.
- RAW (CR2, ARW, NEF, DNG) y HEIC con sus dimensiones reales.

## 1.0.0 · noviembre 2026
- Primera versión: indexado local, búsqueda en español, parecidas, duplicados, exportar copias.
