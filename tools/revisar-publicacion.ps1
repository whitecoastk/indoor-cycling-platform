# Revisa el repositorio antes de subirlo a GitHub (o a cualquier sitio público).
# Uso, desde la carpeta del repositorio:
#   powershell -ExecutionPolicy Bypass -File tools\revisar-publicacion.ps1
# No cambia nada: solo lee y dice qué hay que arreglar. Sale con código 1 si algo falla.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$fallos = 0
function Fallo($texto) { Write-Host "  FALLA  $texto" -ForegroundColor Red; $script:fallos++ }
function Bien($texto) { Write-Host "  OK     $texto" -ForegroundColor Green }
function Aviso($texto) { Write-Host "  OJO    $texto" -ForegroundColor Yellow }
function Invoke-Git { & git.exe -c safe.directory=* @args }

$archivos = Invoke-Git ls-files

Write-Host "1. Clave de red ANT+ (nunca debe publicarse)"
$llave = 'config\ant-network-key.txt'
if (Test-Path $llave) {
    $hex = ((Get-Content $llave -Raw) -replace '[^0-9A-Fa-f]', '').ToUpper()
    if ($hex.Length -ge 16) {
        $b = for ($i = 0; $i -lt 6; $i += 2) { $hex.Substring($i, 2) }
        $patron = "$($b -join '')|0x$($b[0]), ?0x$($b[1])"
        $enArbol = Invoke-Git grep -i -l -E $patron -- . ':!config'
        if ($enArbol) { Fallo "aparece en: $($enArbol -join ', ')" } else { Bien 'no está en los archivos' }
        $enHistoria = Invoke-Git log --all --oneline -E -i -G $patron
        if ($enHistoria) { Fallo 'aparece en la historia de git' } else { Bien 'no está en la historia de git' }
    } else { Aviso 'el archivo de la clave no parece una clave; no se pudo buscar' }
} else { Aviso 'no hay config\ant-network-key.txt en este equipo; no se pudo buscar la clave' }
if ($archivos -match '^config/') { Fallo 'hay archivos de config/ en git' } else { Bien 'config/ no está en git' }

Write-Host "2. Datos personales y archivos de actividad"
$datos = $archivos | Where-Object { $_ -match '^(data|publicado)/' -or $_ -match '\.(fit|gpx|tcx|zwo|osm\.json)$' }
if ($datos) { Fallo "archivos de datos en git: $($datos -join ', ')" } else { Bien 'sin data/, FIT, GPX ni ZWO en git' }
$correo = Invoke-Git grep -n -I -E '[A-Za-z0-9._%+-]+@(gmail|hotmail|outlook|yahoo|icloud|live)\.[a-z]+' -- .
if ($correo) { Fallo "correos personales: $($correo -join ' | ')" } else { Bien 'sin correos personales' }
$rutas = Invoke-Git grep -n -I -i -E 'C:\\\\?Users\\\\?[a-z]' -- . ':!tools/revisar-publicacion.ps1'
if ($rutas) { Aviso "rutas de usuario de Windows (revisa que sean ejemplos): $($rutas.Count)" } else { Bien 'sin rutas C:\Users\...' }
$autores = Invoke-Git log --all --format='%an <%ae>' | Sort-Object -Unique
Aviso "autores de los commits (lo que verá todo el mundo): $($autores -join '; ')"

Write-Host "3. Contenido de otras apps (Zwift y demás)"
$zwo = $archivos | Where-Object { $_ -match '(?i)zwift.*\.(exe|dll|xml|log)$' }
if ($zwo) { Fallo "archivos de Zwift en git: $($zwo -join ', ')" } else { Bien 'sin archivos de Zwift' }
$rea = Invoke-Git grep -n -I -i -E 'ZwiftApp\.exe|BleWin10Lib|prefs\.xml|knowndevices\.xml' -- . ':!tools/revisar-publicacion.ps1'
if ($rea) { Fallo "notas del análisis interno de Zwift: $($rea -join ' | ')" } else { Bien 'sin notas del análisis interno de Zwift' }
$histRea = Invoke-Git log --all --oneline -E -G 'ZwiftApp\.exe|BleWin10Lib|knowndevices\.xml'
if ($histRea) { Aviso 'la historia de git aún tiene notas del análisis de Zwift: publica una historia nueva (ver docs/PUBLICAR.md)' } else { Bien 'la historia no tiene notas del análisis de Zwift' }

Write-Host "4. Archivos grandes"
$grandes = $archivos | Where-Object { (Test-Path $_) -and (Get-Item $_).Length -gt 5MB }
if ($grandes) { Fallo "más de 5 MB: $($grandes -join ', ')" } else { Bien 'ningún archivo de más de 5 MB' }

Write-Host ""
if ($fallos) { Write-Host "Hay $fallos cosas que arreglar antes de publicar." -ForegroundColor Red; exit 1 }
Write-Host "Listo para publicar (revisa también los avisos OJO)." -ForegroundColor Green
