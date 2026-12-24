; =====================================================================
; MooLog 自定义安装逻辑（electron-builder 官方扩展点，经 nsis.include 挂入）
;
; 解决本机实测出的三类安装问题：
; 1) 升级安装时，正在运行的 MooLog（关窗只是缩到托盘，进程还活着）会锁住
;    安装目录里的文件 → 旧版卸载器删文件失败 → 安装器重试 6 次后弹出
;    「MooLog 无法关闭。请手动关闭它，然后单击重试以继续。」
;    → customInit 在一切开始前强制结束 MooLog 进程，锁随之解除。
; 2) 部分环境下 electron-builder 内部的 registryAddInstallInfo / 快捷方式创建
;    偶发整体不生效（实测 0.3.0 装完「应用和功能」仍显示 0.1.0、无快捷方式）。
;    → customInstall 亲手补齐标准卸载注册表项与快捷方式，键位/键值与
;    electron-builder 约定完全一致，内部卸载器仍可正常清理。
; 3) 本机安全环境下沙箱化的 Chromium 启动即崩（见 src/main/preboot.ts），
;    快捷方式必须带 --no-sandbox 参数启动。
; =====================================================================

/** 安装器初始化（.onInit，页面出现前）：强制结束正在运行的 MooLog */
!macro customInit
  nsExec::Exec 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
!macroend

/** 卸载器初始化：同样先结束进程，保证卸载不被文件占用卡死 */
!macro customUnInit
  nsExec::Exec 'taskkill /F /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
!macroend

/** 安装收尾（文件复制完成后）：补写卸载注册表项 + 创建快捷方式 */
!macro customInstall
  ; ---- 安装信息（内部卸载器按这些键做升级清理）----
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation "$INSTDIR"
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts "true"
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutName "${SHORTCUT_NAME}"

  ; ---- 卸载注册表项（「应用和功能」列表）----
  StrCpy $0 "$INSTDIR\${UNINSTALL_FILENAME}"
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayName "${UNINSTALL_DISPLAY_NAME}"
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$0" /currentuser'
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString '"$0" /currentuser /S'
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  !ifdef COMPANY_NAME
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "Publisher" "${COMPANY_NAME}"
  !endif
  WriteRegDWORD SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" NoModify 1
  WriteRegDWORD SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" NoRepair 1

  ; ---- 快捷方式（开始菜单 + 桌面；--no-sandbox 见本文件头部说明 3）----
  ; CreateShortCut 会覆盖 electron-builder 建好的快捷方式，必须补回 AUMID，
  ; 否则 Windows Toast 通知（下班提醒）无法关联到本应用。
  CreateShortCut "$SMPROGRAMS\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--no-sandbox"
  ClearErrors
  WinShell::SetLnkAUMI "$SMPROGRAMS\${SHORTCUT_NAME}.lnk" "${APP_ID}"
  CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--no-sandbox"
  ClearErrors
  WinShell::SetLnkAUMI "$DESKTOP\${SHORTCUT_NAME}.lnk" "${APP_ID}"
!macroend
