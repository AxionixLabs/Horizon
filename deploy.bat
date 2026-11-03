@echo off
setlocal EnableExtensions

rem NEEWER RelayHub Windows 部署入口，凭据通过 SSH 交互输入。
rem NEEWER 更新部署可使用 --use-server-env 保留服务器环境配置。

set "DEPLOY_HOST=192.168.2.82"
set "DEPLOY_PORT=2033"
set "DEPLOY_USER=root"
set "DEPLOY_DIR=/service/relayhub"
set "DEPLOY_NONCE=%RANDOM%-%RANDOM%"
set "REMOTE_ARCHIVE=/tmp/relayhub-deploy-%DEPLOY_NONCE%.tar.gz"
set "REMOTE_STAGE=/tmp/relayhub-stage-%DEPLOY_NONCE%"
set "LOCAL_ARCHIVE=%TEMP%\relayhub-deploy-%RANDOM%-%RANDOM%.tar.gz"
set "ENV_ARCHIVE=.env"
if "%~1"=="--use-server-env" set "ENV_ARCHIVE="
if not "%~1"=="" if not "%~1"=="--use-server-env" (
  echo [ERROR] Usage: deploy.bat [--use-server-env]
  exit /b 1
)

cd /d "%~dp0"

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
if defined ENV_ARCHIVE if not exist ".env" (
  echo [ERROR] .env was not found. Create it and set the webhook and DingTalk secrets.
  exit /b 1
)
if defined ENV_ARCHIVE findstr /i /c:"replace-with" /c:"SECxxxxxxxx" ".env" >nul && (
  echo [ERROR] .env still contains placeholder values. Set ASTRA_QA_ACCESS_TOKEN and ASTRA_QA_SECRET first.
  exit /b 1
)

echo [1/4] Verifying source, tests, coverage and production build...
call npm run verify
if errorlevel 1 goto :failed

set "RELEASE_COMMIT=local"
for /f %%i in ('git rev-parse --short HEAD 2^>nul') do set "RELEASE_COMMIT=%%i"
set "RELEASE_DIRTY="
for /f %%i in ('git status --porcelain --untracked-files^=normal 2^>nul') do set "RELEASE_DIRTY=-dirty"
set "RELEASE_ID=%RELEASE_COMMIT%%RELEASE_DIRTY%-%DEPLOY_NONCE%"

echo [2/4] Creating deployment archive...
tar -czf "%LOCAL_ARCHIVE%" --exclude=node_modules --exclude=dist --exclude=.git --exclude=.idea .dockerignore %ENV_ARCHIVE% Dockerfile docker-compose.yml package.json package-lock.json tsconfig.json src deploy
if errorlevel 1 goto :failed

echo [3/4] Uploading to %DEPLOY_USER%@%DEPLOY_HOST%:%DEPLOY_PORT%...
echo Enter the SSH password when prompted.
scp -O -P %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%LOCAL_ARCHIVE%" "%DEPLOY_USER%@%DEPLOY_HOST%:%REMOTE_ARCHIVE%"
if errorlevel 1 goto :failed

echo [4/4] Replacing containers on the server...
echo Enter the SSH password again when prompted.
ssh -p %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%DEPLOY_USER%@%DEPLOY_HOST%" "chmod 600 '%REMOTE_ARCHIVE%' && mkdir -m 700 '%REMOTE_STAGE%' && tar -xzf '%REMOTE_ARCHIVE%' -C '%REMOTE_STAGE%' && chmod 700 '%REMOTE_STAGE%/deploy/remote-deploy.sh' && '%REMOTE_STAGE%/deploy/remote-deploy.sh' '%DEPLOY_DIR%' '%REMOTE_STAGE%' '%RELEASE_ID%'; deploy_status=$?; rm -f '%REMOTE_ARCHIVE%'; exit $deploy_status"
if errorlevel 1 goto :failed

del /q "%LOCAL_ARCHIVE%" >nul 2>&1
echo.
echo [OK] RelayHub deployment completed.
echo Health endpoint on server: http://127.0.0.1:8000/health
echo Webhook endpoint on server: http://127.0.0.1:8000/webhook
echo ZenTao BUG submission endpoint: http://127.0.0.1:8011/api/v1/zentao-bugs-events/submissions
echo Deployment directory: %DEPLOY_DIR%
exit /b 0

:failed
set "RESULT=%ERRORLEVEL%"
del /q "%LOCAL_ARCHIVE%" >nul 2>&1
echo.
echo [ERROR] Deployment failed with exit code %RESULT%.
exit /b %RESULT%
