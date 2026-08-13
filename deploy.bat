@echo off
setlocal EnableExtensions

rem RelayHub interactive deployment for Windows.
rem SSH passwords are entered directly into ssh/scp and are never stored here.

set "DEPLOY_HOST=192.168.2.82"
set "DEPLOY_PORT=2033"
set "DEPLOY_USER=root"
set "DEPLOY_DIR=/service/relayhub"
set "REMOTE_ARCHIVE=/tmp/relayhub-deploy.tar.gz"
set "LOCAL_ARCHIVE=%TEMP%\relayhub-deploy-%RANDOM%-%RANDOM%.tar.gz"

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
if not exist ".env" (
  echo [ERROR] .env was not found. Create it and set the webhook and DingTalk secrets.
  exit /b 1
)
findstr /i /c:"replace-with" /c:"SECxxxxxxxx" ".env" >nul && (
  echo [ERROR] .env still contains placeholder values. Set DINGTALK_ACCESS_TOKEN and DINGTALK_SECRET first.
  exit /b 1
)

echo [1/5] Running tests...
call npm test
if errorlevel 1 goto :failed

echo [2/5] Running type check and production build...
call npm run typecheck
if errorlevel 1 goto :failed
call npm run build
if errorlevel 1 goto :failed

echo [3/5] Creating deployment archive...
tar -czf "%LOCAL_ARCHIVE%" --exclude=node_modules --exclude=dist --exclude=.git --exclude=.idea .dockerignore .env Dockerfile docker-compose.yml package.json package-lock.json tsconfig.json src deploy
if errorlevel 1 goto :failed

echo [4/5] Uploading to %DEPLOY_USER%@%DEPLOY_HOST%:%DEPLOY_PORT%...
echo Enter the SSH password when prompted.
scp -P %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%LOCAL_ARCHIVE%" "%DEPLOY_USER%@%DEPLOY_HOST%:%REMOTE_ARCHIVE%"
if errorlevel 1 goto :failed

echo [5/5] Replacing containers on the server...
echo Enter the SSH password again when prompted.
ssh -p %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%DEPLOY_USER%@%DEPLOY_HOST%" "mkdir -p '%DEPLOY_DIR%' && if [ -f '%DEPLOY_DIR%/docker-compose.yml' ]; then cd '%DEPLOY_DIR%' && docker compose down --remove-orphans; fi && rm -rf '%DEPLOY_DIR%/src' '%DEPLOY_DIR%/deploy' '%DEPLOY_DIR%/dist' && tar -xzf '%REMOTE_ARCHIVE%' -C '%DEPLOY_DIR%' && chmod 700 '%DEPLOY_DIR%/deploy/remote-deploy.sh' && '%DEPLOY_DIR%/deploy/remote-deploy.sh' '%DEPLOY_DIR%' && rm -f '%REMOTE_ARCHIVE%'"
if errorlevel 1 goto :failed

del /q "%LOCAL_ARCHIVE%" >nul 2>&1
echo.
echo [OK] RelayHub deployment completed.
echo Health endpoint on server: http://127.0.0.1:8000/health
echo Webhook endpoint on server: http://127.0.0.1:8000/webhook
echo Deployment directory: %DEPLOY_DIR%
exit /b 0

:failed
set "RESULT=%ERRORLEVEL%"
del /q "%LOCAL_ARCHIVE%" >nul 2>&1
echo.
echo [ERROR] Deployment failed with exit code %RESULT%.
exit /b %RESULT%
