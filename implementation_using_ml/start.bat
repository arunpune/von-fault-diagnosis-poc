@echo off
setlocal EnableExtensions DisableDelayedExpansion
title FaultTrace

pushd "%~dp0." || goto :showError
if not exist "compose.yaml" (
    echo Could not find the FaultTrace compose.yaml in "%CD%".
    goto :failed
)
where.exe docker.exe >nul 2>&1 || (
    echo Install Docker Desktop to run FaultTrace.
    goto :failed
)
docker.exe info --format "{{.ServerVersion}}" >nul 2>&1
if errorlevel 1 (
    echo Starting Docker Desktop...
    docker.exe desktop start --timeout 180 || goto :failed
)

rem Use the standalone ML stack and its own ports.
set "COMPOSE_FILE=compose.yaml"
echo Checking FaultTrace images against this checkout...
docker.exe compose build || goto :failed
echo Starting FaultTrace and waiting for the services, including the sensor model...
docker.exe compose up -d --wait --wait-timeout 4920
if errorlevel 1 (
    echo Retrying startup once with the existing images...
    docker.exe desktop start --timeout 180 || goto :failed
    docker.exe compose up -d --no-build --wait --wait-timeout 300 || goto :failed
)

set "binding="
for /f "delims=" %%B in ('docker.exe compose port frontend 8080') do set "binding=%%B"
if not defined binding (
    echo Docker could not find the dashboard's published port.
    goto :failed
)
rem The final field is the port for both IPv4 and IPv6 bindings.
for %%P in (%binding::= %) do set "dashboardPort=%%P"
set "dashboardUrl=http://localhost:%dashboardPort%/"
curl.exe --noproxy "*" --fail --silent --show-error --output NUL --max-time 5 --retry 5 --retry-connrefused --retry-delay 1 "%dashboardUrl%api/health" || goto :failed

set "chrome=chrome.exe"
for %%C in ("%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "%ProgramFiles%\Google\Chrome\Application\chrome.exe") do if exist "%%~C" set "chrome=%%~C"
echo Opening %dashboardUrl% in Google Chrome...
start "" "%chrome%" "%dashboardUrl%" || goto :failed
popd
exit /b 0

:failed
popd
:showError
echo FaultTrace launcher stopped. See the message above.
pause
exit /b 1
