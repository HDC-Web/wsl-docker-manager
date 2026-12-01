!ifndef BUILD_UNINSTALLER

; 安装程序只负责安装 WSL Docker Manager 本体。
; WSL2 / Docker CE 由用户自行准备，安装阶段不再检测、安装或重启续装。

Var ConfigSource

!macro customInit
  ; 企业部署：解析静默参数中的预置配置路径。/S 由 NSIS 本身处理（跳过所有交互页面）。
  StrCpy $ConfigSource ""
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/CONFIG=" $R1
  IfErrors +3 0
    StrCpy $ConfigSource $R1
    ; 去掉参数值两端的引号
    StrCpy $2 $ConfigSource 1
    ${If} $2 == '"'
      StrCpy $ConfigSource $ConfigSource -1 1
      StrCpy $2 $ConfigSource -1
      StrCpy $ConfigSource $ConfigSource $2
    ${EndIf}
!macroend

!macro customInstall
  ${If} $ConfigSource != ""
    CopyFiles /SILENT "$ConfigSource" "$INSTDIR\wdm-bootstrap.json"
  ${EndIf}
!macroend

!endif
