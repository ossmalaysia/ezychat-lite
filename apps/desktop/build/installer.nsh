; EzyChat installer hooks (electron-builder `nsis.include`).
;
; A manual install over a background-service install: the running service holds the program files, so it is stopped
; before the files are replaced, and started again after a complete install (owner report 2026-12-18: after a manual
; install the service stayed stopped until someone started it).
;
; Silent installs (/S) are the in-app update helper's (apps/desktop/src/updater/install.ts): it stops the service,
; checks the new version, starts it and rolls back itself, so these hooks do nothing then.
;
; The service id is the product's `serviceId` (apps/desktop/src/product.ts, pinned by product.test.ts).
!define EZYCHAT_SERVICE_ID "wa-team-inbox"

!macro customInit
  IfSilent ezychat_init_done
  ; Stop the service only when it is installed and not already stopped; wait up to 60 s for it to stop.
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$s = Get-Service -Name ${EZYCHAT_SERVICE_ID} -ErrorAction SilentlyContinue; if ($$s -and $$s.Status -ne [ServiceProcess.ServiceControllerStatus]::Stopped) { Stop-Service -Name ${EZYCHAT_SERVICE_ID} -Force; $$s.WaitForStatus([ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(60)) }; exit 0"'
  Pop $0
  ezychat_init_done:
!macroend

!macro customInstall
  IfSilent ezychat_install_done
  ; Start the service again when it is installed (a first install has none: the app offers it later).
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "if (Get-Service -Name ${EZYCHAT_SERVICE_ID} -ErrorAction SilentlyContinue) { Start-Service -Name ${EZYCHAT_SERVICE_ID} }; exit 0"'
  Pop $0
  ezychat_install_done:
!macroend
