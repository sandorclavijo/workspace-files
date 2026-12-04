# Workspace Files

![Logo de Workspace Files](public/file-workspace-logo.png)

Explorador de archivos de escritorio para Windows con espacios de trabajo, accesos directos, pestañas, búsqueda global, vistas previas y metadatos.
Construido con **Electron 33 + React 19 + TypeScript + Vite**.

Versión actual: **1.0.0**.

## Descarga

Descarga la versión más reciente para Windows 11 desde [sandorclavijo.com/downloads/workspace-files](https://sandorclavijo.com/downloads/workspace-files).

## Apoya el proyecto

Si Workspace Files te resulta útil, puedes [apoyar el proyecto en Ko-fi](https://ko-fi.com/sandorclavijo). Tu donación ayuda a mejorar y mantener la aplicación.

## Funciones

- **Espacios de trabajo** con grupos anidados y accesos directos persistentes.
- **Pestañas independientes** por espacio, con historial, breadcrumbs y rutas editables.
- **Vistas** de cuadrícula, lista y detalles; columnas personalizables con controles mediante clic derecho en la cabecera de detalles (fecha de modificación, tipo, tamaño, fecha de creación, dimensiones, duración y ruta), anchos de columna ajustables y orden por nombre, fecha de modificación, tipo, tamaño, fecha de creación, dimensiones, duración o ruta; miniaturas de imágenes con interruptor.
- **Búsqueda por nombre** en la carpeta actual y **búsqueda global** en todo el equipo, con filtros por tipo, extensión y fecha.
- **Búsqueda dentro del contenido** de archivos de texto y documentos (DOCX, XLSX, PPTX, ODF, RTF y PDF), con límites de tiempo, tamaño y cantidad de archivos para mantener la aplicación receptiva.
- **Búsquedas guardadas** por espacio de trabajo.
- **Etiquetas y notas** por ruta, además de una lista de elementos recientes.
- **Panel de vista previa** para imágenes, texto y documentos de Office/PDF (texto extraído sin formato).
- **Creación de archivos** con plantillas reales para TXT, DOCX, XLSX, PPTX, PDF, RTF, CSV, HTML, Markdown, Python y JSON.
- **Operaciones de archivos**: renombrar, copiar, mover, arrastrar y soltar, enviar a la Papelera y deshacer durante la sesión actual.
- **Menús contextuales**, paleta de comandos (`Ctrl+P`), acceso al terminal de la carpeta actual, «Abrir con» y propiedades nativas de Windows.

## Requisitos

- Windows 10/11 (el empaquetado y varias integraciones son específicos de Windows).
- Node.js 20 o superior.

## Desarrollo

```bash
npm install
npm run dev        # compila Electron y arranca Vite + Electron
```

Otros comandos:

```bash
npm run typecheck  # comprueba los tipos del renderer y del proceso principal
npm run build      # compila Electron y el renderer, y genera dist/
npm run start      # abre la aplicación ya compilada
npm run smoke      # build + prueba E2E con Playwright
npm run icon       # regenera build/icon.ico
npm run dist:win   # instalador NSIS x64 en release/
```

## Estructura

```
electron/            Proceso principal (IPC, sistema de archivos, ventana)
  main.ts            Registro de IPC, búsqueda, operaciones y seguridad
  document-text.ts   Extracción de texto de DOCX/XLSX/PPTX/ODF/RTF/PDF
  file-templates.ts  Plantillas binarias para archivos nuevos
  preload.cts        Puente contextBridge (API mínima)
shared/types.ts      Tipos y constantes compartidos
src/                 Renderer React
  App.tsx            Estado principal, pestañas, diálogos y comandos
  components/        Vistas, paneles y diálogos
scripts/
  dev.mjs            Arranque de desarrollo
  smoke.mjs          Prueba E2E completa
  make-icon.mjs      Generador de build/icon.ico sin dependencias
```

## Seguridad

El proyecto está diseñado para que ninguna acción destructiva ocurra sin una confirmación explícita del usuario.

- **Eliminar siempre pasa por la Papelera de Windows** (`shell.trashItem`) y por un diálogo de confirmación en la interfaz. La UI no elimina archivos permanentemente.
- **Rutas protegidas**: el proceso principal rechaza eliminar unidades completas, la carpeta de instalación, los datos de la aplicación, la carpeta del usuario y directorios críticos del sistema.
- **Nunca se sobrescribe** al copiar, mover o renombrar: si el destino existe, la operación falla y se informa.
- **Deshacer con verificación**: las operaciones que deshacen una creación comparan una firma del árbol antes de cambiar nada; si el elemento cambió, no se deshace.
- **Aislamiento del renderer**: `contextIsolation`, `sandbox`, sin `nodeIntegration` ni `webviewTag`, navegación y ventanas nuevas bloqueadas, permisos del navegador denegados y CSP restrictiva.
- **IPC validado**: cada handler comprueba que el remitente sea la ventana propia y la aplicación usa una única instancia.
- **Lecturas acotadas**: vistas previas, miniaturas y búsqueda por contenido tienen límites de bytes, entradas ZIP, tiempo y resultados. La extracción de documentos es puramente en memoria, de solo lectura y sin parsers que resuelvan entidades externas (sin XXE).
- **Sin dependencias de red**: la aplicación no descarga contenido ni carga recursos remotos.

## Solución de problemas de empaquetado

- Si `electron-builder` falla al extraer `winCodeSign` con un error de `Cannot create symbolic link`, Windows está bloqueando los enlaces simbólicos. Activa el **Modo para desarrolladores** de Windows o ejecuta la terminal como administrador una vez; después vuelve a ejecutar `npm run dist:win`.
- El instalador no está firmado digitalmente. Windows SmartScreen puede mostrar una advertencia hasta que se configure un certificado de firma.

## Limitaciones conocidas

- **Windows**: el listado de unidades, «Abrir con», el acceso al terminal y el instalador NSIS son específicos de Windows.
- **Deshacer** solo vive durante la sesión actual y se reinicia al cerrar la aplicación. Se mantiene así a propósito para no ejecutar eliminaciones diferidas tras un reinicio.
- **Vista previa de documentos**: se muestra el texto extraído, no el diseño original. Un PDF escaneado o con fuentes no estándar puede no producir texto.
- **Búsqueda por contenido**: no hay un índice persistente; los archivos se leen bajo demanda con límites. Los binarios y archivos muy grandes se omiten.
- **Idioma**: la interfaz está actualmente en español y sus textos están incluidos en el código, sin i18n.

See [README.md](README.md) for the English documentation.
