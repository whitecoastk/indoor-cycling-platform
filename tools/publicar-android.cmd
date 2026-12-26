@echo off
rem Genera el instalador para telefono y tablet Android:
rem   publicado\android\IndoorCyclingPlatform.apk
rem Necesita las herramientas de docs\05-modulos.md (apartado Android), por defecto en D:\Android-dev;
rem si estan en otra carpeta: set ANDROID_DEV=C:\otra\carpeta
setlocal
cd /d "%~dp0.."
if not defined ANDROID_DEV set "ANDROID_DEV=D:\Android-dev"
for /d %%d in ("%ANDROID_DEV%\jdk\jdk-21*") do set "JAVA_HOME=%%d"
if not exist "%ANDROID_DEV%\dotnet\dotnet.exe" (echo Faltan las herramientas en %ANDROID_DEV%.& goto :error)
if not exist "%JAVA_HOME%\bin\keytool.exe" (echo Falta el JDK 21 en %ANDROID_DEV%\jdk.& goto :error)
set "DOTNET_ROOT=%ANDROID_DEV%\dotnet"
set "NUGET_PACKAGES=%ANDROID_DEV%\nuget"
set "DOTNET_CLI_TELEMETRY_OPTOUT=1"

rem Android solo actualiza la app si la nueva version lleva la misma firma: no borres este archivo.
set "KEY=%cd%\config\android.keystore"
if not exist "%KEY%" "%JAVA_HOME%\bin\keytool.exe" -genkeypair -keystore "%KEY%" -alias icp -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android -dname "CN=Indoor Cycling Platform" || goto :error

echo [1/2] Compilando la interfaz...
pushd ui
node node_modules\vite\bin\vite.js build || goto :error
popd

echo [2/2] Compilando la app de Android...
"%DOTNET_ROOT%\dotnet.exe" publish src\ICP.Mobile -c Release -v q --nologo ^
  -p:AndroidSdkDirectory="%ANDROID_DEV%\sdk" -p:JavaSdkDirectory="%JAVA_HOME%" ^
  -p:AndroidKeyStore=true -p:AndroidSigningKeyStore="%KEY%" -p:AndroidSigningKeyAlias=icp ^
  -p:AndroidSigningStorePass=android -p:AndroidSigningKeyPass=android || goto :error
if not exist publicado\android mkdir publicado\android
rem /b: con comodin, copy trata el archivo como texto y lo corta.
copy /b /y src\ICP.Mobile\bin\Release\net10.0-android\publish\*-Signed.apk publicado\android\IndoorCyclingPlatform.apk >nul || goto :error

echo.
echo Listo: %cd%\publicado\android\IndoorCyclingPlatform.apk
exit /b 0

:error
echo.
echo Algo fallo. Revisa los mensajes de arriba.
exit /b 1
