# Publicar en GitHub

Guía para subir el código a un repositorio público sin filtrar nada privado ni
pisar derechos de otros. **Nada de esto se hace solo**: cada paso lo decide el dueño
del proyecto.

## 1. Revisión automática

```powershell
powershell -ExecutionPolicy Bypass -File tools\revisar-publicacion.ps1
```

Comprueba, sin cambiar nada:

- que la **clave de red ANT+** (`config/ant-network-key.txt`) no esté ni en los
  archivos ni en la historia de git;
- que no haya datos personales: `data/`, actividades FIT, rutas GPX, entrenamientos
  `.zwo`, edificios descargados, correos o rutas `C:\Users\…`;
- que no haya archivos ni notas del análisis interno de otras apps;
- que ningún archivo pase de 5 MB.

Si dice **FALLA**, no se publica hasta arreglarlo. Los avisos **OJO** son decisiones:
quién firma los commits y qué historia se sube.

## 2. Qué historia subir

La historia local incluye las notas de la primera investigación (registros y
configuración del equipo de desarrollo y el análisis de otra app), que ya se
quitaron de los archivos pero siguen en commits antiguos. Opciones:

| Opción | Ventaja | Inconveniente |
|---|---|---|
| **Historia nueva de un solo commit** (recomendada) | Nada antiguo se publica; simple | Se pierde la historia en GitHub (sigue en tu PC) |
| Reescribir la historia (`git filter-repo`) | Conserva los commits | Más pasos y fácil equivocarse; hay que repetir la revisión |
| Subir la historia tal cual | Ninguna | Publica las notas antiguas: no |

Historia nueva, desde la rama que se quiera publicar (hoy `mundo-3d`, que ya
contiene todo `main`):

```powershell
git checkout --orphan publico
git commit -m "Indoor Cycling Platform 0.1"
```

## 3. Quién firma

Los commits locales dicen `bruno <bruno@local>`. Para GitHub conviene tu usuario y
el correo privado que da GitHub (Settings › Emails › «Keep my email address
private»: `ID+usuario@users.noreply.github.com`):

```powershell
git config user.name "tu-usuario"
git config user.email "ID+tu-usuario@users.noreply.github.com"
git commit --amend --reset-author --no-edit
```

## 4. Subir

1. En GitHub: **New repository**, vacío (sin README ni licencia: ya están aquí).
2. Después:

```powershell
git remote add origin https://github.com/tu-usuario/indoor-cycling-platform.git
git push -u origin publico:main
```

## Zwift, ZWO y otras marcas: qué se cuida

- **Sin código, arte, mapas, textos ni entrenamientos de Zwift.** Los mundos, el
  ciclista, los iconos y el logo son propios.
- **ZWO** es un formato XML abierto y documentado por la comunidad. La app solo
  **importa los archivos que el usuario ya tiene**; no trae ninguno. Importar un
  formato para que funcionen tus propios archivos es interoperabilidad.
- El nombre «Zwift» aparece solo para decir qué se puede importar y qué programas
  cerrar si ocupan la llave ANT+. Es uso descriptivo; `NOTICE.md` y el README
  aclaran que es marca de su dueño y que no hay relación con él.
- Los FIT llevan el fabricante **development**, no el de otra app.
- No se publican notas de análisis de binarios ni registros de otras apps
  (`docs/01-investigacion.md` es la versión pública).
- La pantalla de entrenamiento usa la disposición habitual de las apps de rodillo
  (cifras arriba, perfil abajo) con identidad propia: paleta, tipografía e iconos.

## Otras licencias a tener presentes

- **ANT+:** la clave de red nunca va en el código ni en el repositorio: la licencia de
  Garmin prohíbe redistribuir código fuente que la contenga. Sí va dentro del exe
  que se sube a *Releases* (`tools\publicar-app.cmd` la incluye si existe
  `config/ant-network-key.txt`); quien lo distribuye debe haber aceptado el acuerdo
  ANT+ Adopter. No se usa el logotipo de ANT+ (pide certificación).
- **FIT SDK de Garmin:** se descarga al compilar y tiene su propia licencia (ver la
  excepción en `NOTICE.md`).
- **OpenStreetMap:** los datos los descarga cada usuario y se muestran con su
  crédito (ODbL); el repositorio no incluye datos de mapas.
- **Logo:** hecho con la IA de imágenes de Canva a partir del ciclista de la app.
