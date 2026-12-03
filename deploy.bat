@echo off
setlocal EnableExtensions

rem NEEWER Horizon Windows 部署入口，凭据通过 SSH 交互输入。
rem The local .env is authoritative and is synchronized to the server on every deployment.

set "DEPLOY_HOST=192.168.2.82"
set "DEPLOY_PORT=2033"
set "DEPLOY_USER=root"
set "DEPLOY_DIR=/service/platform"
set "DEPLOY_NONCE=%RANDOM%-%RANDOM%"
set "REMOTE_ARCHIVE=/tmp/platform-deploy-%DEPLOY_NONCE%.tar.gz"
set "REMOTE_STAGE=/tmp/platform-stage-%DEPLOY_NONCE%"
set "LOCAL_ARCHIVE=%TEMP%\platform-deploy-%RANDOM%-%RANDOM%.tar.gz"
cd /d "%~dp0"

if not "%~1"=="" (
  echo [ERROR] Usage: deploy.bat
  exit /b 1
)

set "SSH_EXE=%SystemRoot%\System32\OpenSSH\ssh.exe"
set "SCP_EXE=%SystemRoot%\System32\OpenSSH\scp.exe"
if not exist "%SSH_EXE%" (
  echo [ERROR] OpenSSH ssh was not found.
  exit /b 1
)
if not exist "%SCP_EXE%" (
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
  echo [ERROR] .env still contains placeholder values. Set ASTRA_QA_ACCESS_TOKEN and ASTRA_QA_SECRET first.
  exit /b 1
)

set "RELEASE_COMMIT=local"
for /f %%i in ('git rev-parse --short HEAD 2^>nul') do set "RELEASE_COMMIT=%%i"
set "RELEASE_DIRTY="
for /f %%i in ('git status --porcelain --untracked-files^=normal 2^>nul') do set "RELEASE_DIRTY=-dirty"
set "RELEASE_ID=%RELEASE_COMMIT%%RELEASE_DIRTY%-%DEPLOY_NONCE%"

echo [1/3] Creating deployment archive...
tar -czf "%LOCAL_ARCHIVE%" --exclude=node_modules --exclude=dist --exclude=.git --exclude=.idea .dockerignore .env Dockerfile docker-compose.yml package.json package-lock.json tsconfig.json tsconfig.frontend.json vite.config.ts src frontend deploy
if errorlevel 1 goto :failed

echo [2/3] Uploading to %DEPLOY_USER%@%DEPLOY_HOST%:%DEPLOY_PORT%...
echo Enter the SSH password when prompted.
"%SCP_EXE%" -O -P %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%LOCAL_ARCHIVE%" "%DEPLOY_USER%@%DEPLOY_HOST%:%REMOTE_ARCHIVE%"
if errorlevel 1 goto :failed

echo [3/3] Replacing containers on the server...
echo Enter the SSH password again when prompted.
"%SSH_EXE%" -p %DEPLOY_PORT% -o StrictHostKeyChecking=accept-new "%DEPLOY_USER%@%DEPLOY_HOST%" "chmod 600 '%REMOTE_ARCHIVE%' && mkdir -m 700 '%REMOTE_STAGE%' && tar -xzf '%REMOTE_ARCHIVE%' -C '%REMOTE_STAGE%' && chmod 700 '%REMOTE_STAGE%/deploy/remote-deploy.sh' && '%REMOTE_STAGE%/deploy/remote-deploy.sh' '%DEPLOY_DIR%' '%REMOTE_STAGE%' '%RELEASE_ID%'; deploy_status=$?; rm -f '%REMOTE_ARCHIVE%'; exit $deploy_status"
if errorlevel 1 goto :failed

del /q "%LOCAL_ARCHIVE%" >nul 2>&1
echo.
echo [OK] Horizon deployment completed.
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
