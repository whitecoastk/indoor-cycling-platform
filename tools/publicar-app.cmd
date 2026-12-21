@echo off
rem Genera la app de escritorio lista para abrir con doble clic:
rem   publicado\ICP\IndoorCyclingPlatform.exe  (autocontenida: no necesita instalar .NET)
rem Uso: doble clic en este archivo, o desde una consola: tools\publicar-app.cmd
setlocal
cd /d "%~dp0.."

echo [1/3] Compilando la interfaz...
pushd ui
node node_modules\vite\bin\vite.js build || goto :error
popd

echo [2/3] Publicando la app (Release, win-x64)...
rem Con config\ant-network-key.txt la clave ANT+ va dentro del exe (exige haber aceptado el acuerdo ANT+ Adopter).
if exist config\ant-network-key.txt (echo     La clave ANT+ va incluida en el exe.) else (echo     Sin config\ant-network-key.txt: cada usuario pondra su clave en Dispositivos.)
"C:\Program Files\dotnet\dotnet.exe" publish src\ICP.App -c Release -r win-x64 --self-contained true -p:EmbedAntKey=true ^
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:DebugType=none ^
  -o publicado\ICP || goto :error

echo [3/3] Copiando la interfaz...
del /q publicado\ICP\*.xml 2>nul
if exist publicado\ICP\ui rmdir /s /q publicado\ICP\ui
xcopy /e /i /q ui\dist publicado\ICP\ui >nul || goto :error

rem Version 3D: usa los datos de la app principal (perfil, dispositivos, historial) si esta al lado.
set "MAIN=%cd:-Mundo3D=%\data"
if exist "%MAIN%\profile.json" (echo %MAIN%>publicado\ICP\data-dir.txt) else (del /q publicado\ICP\data-dir.txt 2>nul)

echo.
echo Listo: %cd%\publicado\ICP\IndoorCyclingPlatform.exe
echo Dentro del repositorio usa tus datos de "data" y la clave de "config".
echo Copiada a otro PC guarda los datos en %%LOCALAPPDATA%%\IndoorCyclingPlatform.
exit /b 0

:error
echo.
echo Algo fallo. Revisa los mensajes de arriba.
exit /b 1
