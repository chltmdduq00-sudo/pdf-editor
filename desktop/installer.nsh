; Windows ‘기본 앱’ 목록에 등록한다. 실제 기본 앱 지정은 Windows가 사용자에게만 허용한다.
!macro customInstall
  WriteRegStr HKCU "Software\PDFEditorKR\Capabilities" "ApplicationName" "PDF 편집기"
  WriteRegStr HKCU "Software\PDFEditorKR\Capabilities" "ApplicationDescription" "PDF를 읽고 고치는 프로그램"
  WriteRegStr HKCU "Software\PDFEditorKR\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\PDFEditorKR\Capabilities\FileAssociations" ".pdf" "PDFEditorKR.pdf"
  WriteRegStr HKCU "Software\RegisteredApplications" "PDFEditorKR" "Software\PDFEditorKR\Capabilities"
  WriteRegStr HKCU "Software\Classes\.pdf\OpenWithProgids" "PDFEditorKR.pdf" ""
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "PDF 편집기"
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".pdf" ""
  ; electron-builder가 쓴 명령에는 경로 따옴표가 없어 사용자 이름에 띄어쓰기가 있으면 깨질 수 있다
  WriteRegStr HKCU "Software\Classes\PDFEditorKR.pdf\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\PDFEditorKR.pdf\shell\open" "" "PDF 편집기로 열기"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "PDFEditorKR"
  DeleteRegKey HKCU "Software\PDFEditorKR"
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "PDFEditorKR.pdf"
  DeleteRegKey HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
!macroend
