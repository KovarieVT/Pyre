; ============================================================================
;  Pyre — Windows installer wizard (Inno Setup 6.6+)
;  Build: iscc installer\Pyre.iss /DSourceDir=<staged app folder> /DAppVersion=0.1.0 /DWebView2Setup=<bootstrapper exe>
;  The staged folder is assembled by .github/workflows/windows-build.yml:
;     Pyre.exe (+ WebView2 DLLs), ui\ (the interface), server\ (node.exe + the Pyre server)
; ============================================================================

#ifndef AppVersion
  #define AppVersion "0.1.1"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\Pyre"
#endif
#ifndef WebView2Setup
  #define WebView2Setup "..\dist\MicrosoftEdgeWebview2Setup.exe"
#endif
#define AppName "Pyre"
#define AppExe  "Pyre.exe"

[Setup]
; Never change AppId: it is how upgrades find the existing installation.
AppId={{B7A1E0C4-2F5D-4D0B-9E63-7C1A54E0F1D2}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppName}
VersionInfoVersion={#AppVersion}.0
VersionInfoDescription={#AppName} Setup
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
UsePreviousAppDir=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
; Installs just for you by default (no administrator prompt); "for all users" is offered too.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
OutputDir=..\dist
OutputBaseFilename=Pyre-{#AppVersion}-Setup
SetupIconFile=assets\setup.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
WizardStyle=modern dark hidebevels
WizardBackColor=#0B0404
WizardSizePercent=115
WizardImageFile=assets\wizard_side_100.bmp,assets\wizard_side_125.bmp,assets\wizard_side_150.bmp,assets\wizard_side_200.bmp
WizardSmallImageFile=assets\wizard_small_100.bmp,assets\wizard_small_125.bmp,assets\wizard_small_150.bmp,assets\wizard_small_200.bmp
WizardImageStretch=no
Compression=lzma2/ultra64
SolidCompression=yes
SetupLogging=yes
CloseApplications=force
RestartApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"

[Messages]
en.WelcomeLabel1=Welcome to Pyre
en.WelcomeLabel2=Connect. Chat. Belong.%n%nPyre is your own chat app: communities, channels, direct messages, voice, video and screen share. This wizard installs [name/ver] on your computer.
en.FinishedHeadingLabel=The fire is lit.
en.FinishedLabel=Pyre is installed. Create your account on the sign-in screen and start a community.
en.SelectDirLabel3=Choose where Pyre is installed. Your account, messages and settings are kept in %APPDATA%\Pyre, so they stay when you update or reinstall.
en.ButtonInstall=&Install

[Tasks]
Name: "desktopicon";   Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"
Name: "startmenuicon"; Description: "Create a &Start menu shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#WebView2Setup}"; DestDir: "{tmp}"; DestName: "MicrosoftEdgeWebview2Setup.exe"; Flags: deleteafterinstall; Check: NeedsWebView2

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: startmenuicon
Name: "{autodesktop}\{#AppName}";  Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing the display engine (Microsoft Edge WebView2)..."; Check: NeedsWebView2; Flags: waituntilterminated
Filename: "{app}\{#AppExe}"; Description: "Launch Pyre"; Flags: nowait postinstall skipifsilent runasoriginaluser

[UninstallRun]
Filename: "{cmd}"; Parameters: "/C taskkill /IM {#AppExe} /F"; Flags: runhidden; RunOnceId: "StopPyre"

[Registry]
; Remove the "start with Windows" entry on uninstall if Pyre's settings created it.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueName: "Pyre"; ValueType: none; Flags: uninsdeletevalue dontcreatekey

[Code]
// Windows 11 always has WebView2; Windows 10 usually does. Install it only when it is missing.
function NeedsWebView2: Boolean;
var
  Version: String;
begin
  Result := True;
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version)
     and (Version <> '') and (Version <> '0.0.0.0') then
    Result := False
  else if RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version)
     and (Version <> '') and (Version <> '0.0.0.0') then
    Result := False;
end;
