@echo off
setlocal EnableExtensions

rem NEEWER RelayHub Windows 部署入口，凭据通过 SSH 交互输入。
rem By default sync local .env; use --use-server-env to keep the server environment.

set "DEPLOY_HOST=192.168.2.82"
set "DEPLOY_PORT=2033"
set "DEPLOY_USER=root"
set "DEPLOY_DIR=/service/relayhub"
set "DEPLOY_NONCE=%RANDOM%-%RANDOM%"
set "REMOTE_ARCHIVE=/tmp/relayhub-deploy-%DEPLOY_NONCE%.tar.gz"
set "REMOTE_STAGE=/tmp/relayhub-stage-%DEPLOY_NONCE%"
set "LOCAL_ARCHIVE=%TEMP%\relayhub-deploy-%RANDOM%-%RANDOM%.tar.gz"
cd /d "%~dp0"

set "USE_SERVER_ENV="
set "ARCHIVE_ENV_OPTION="
if /i "%~1"=="--use-server-env" (
  set "USE_SERVER_ENV=1"
  set "ARCHIVE_ENV_OPTION=--exclude=.env"
)
if not "%~1"=="" if /i not "%~1"=="--use-server-env" (
  echo [ERROR] Usage: deploy.bat [--use-server-env]
  exit /b 1
)

where ssh >nul 2>&1 || (
  echo [ERROR] OpenSSH ssh was not found.
  exit /b 1
)
where scp >nul 2>&1 || (
  echo [ERROR] OpenSSH scp was not found.
  exit /b 1
)
where tar >nul 2>&1 || (
  echo [ERROR] tar was not found.
  exit /b 1
)
if not defined USE_SERVER_ENV (
  if not exist ".env" (
    echo [ERROR] .env was not found. Create it and set the webhook and DingTalk secrets.
    exit /b 1
  )
  findstr /i /c:"replace-with" /c:"SECxxxxxxxx" ".env" >nul && (
    echo [ERROR] .env still contains placeholder values. Set ASTRA_QA_ACCESS_TOKEN and ASTRA_QA_SECRET first.
    exit /b 1
  )
)

set "RELEASE_COMMIT=local"
for /f %%i in ('git rev-parse --short HEAD 2^>nul') do set "RELEASE_COMMIT=%%i"
set "RELEASE_DIRTY="
for /f %%i in ('git status --porcelain --untracked-files^=normal 2^>nul') do set "RELEASE_DIRTY=-dirty"
set "RELEASE_ID=%RELEASE_COMMIT%%RELEASE_DIRTY%-%DEPLOY_NONCE%"

echo [1/3] Creating deployment archive...
tar -czf "%LOCAL_ARCHIVE%" --exclude=node_modules --exclude=dist --exclude=.git --exclude=.idea %ARCHIVE_ENV_OPTION% .dockerignore .env Dockerfile docker-compose.yml package.json package-lock.json tsconfig.json src deploy
if errorlevel 1 goto :failed

echo [2/3] Uploading to %DEPLOY_USER%@%DEPLOY_HOST%:%DEPLOY_PORT%...
echo Enter the SSH password when prompted.
scp -O -P %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%LOCAL_ARCHIVE%" "%DEPLOY_USER%@%DEPLOY_HOST%:%REMOTE_ARCHIVE%"
if errorlevel 1 goto :failed

echo [3/3] Replacing containers on the server...
echo Enter the SSH password again when prompted.
set "REMOTE_ENV_PREP="
if defined USE_SERVER_ENV set "REMOTE_ENV_PREP=&& test -f '%DEPLOY_DIR%/.env' && cp '%DEPLOY_DIR%/.env' '%REMOTE_STAGE%/.env'"
ssh -p %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%DEPLOY_USER%@%DEPLOY_HOST%" "chmod 600 '%REMOTE_ARCHIVE%' && mkdir -m 700 '%REMOTE_STAGE%' && tar -xzf '%REMOTE_ARCHIVE%' -C '%REMOTE_STAGE%' %REMOTE_ENV_PREP% && chmod 700 '%REMOTE_STAGE%/deploy/remote-deploy.sh' && '%REMOTE_STAGE%/deploy/remote-deploy.sh' '%DEPLOY_DIR%' '%REMOTE_STAGE%' '%RELEASE_ID%'; deploy_status=$?; rm -f '%REMOTE_ARCHIVE%'; exit $deploy_status"
if errorlevel 1 goto :failed

del /q "%LOCAL_ARCHIVE%" >nul 2>&1
echo.
echo [OK] RelayHub deployment completed.
echo Health endpoint on server: http://127.0.0.1:8000/health
echo Webhook endpoint on server: http://127.0.0.1:8000/webhook
echo ZenTao BUG submission endpoint: http://127.0.0.1:8000/submissions
echo Deployment directory: %DEPLOY_DIR%
exit /b 0

:failed
set "RESULT=%ERRORLEVEL%"
del /q "%LOCAL_ARCHIVE%" >nul 2>&1
echo.
echo [ERROR] Deployment failed with exit code %RESULT%.
exit /b %RESULT%
