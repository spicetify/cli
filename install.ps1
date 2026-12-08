$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

#region Variables
$spicetifyFolderPath = "$env:LOCALAPPDATA\spicetify"
$spicetifyOldFolderPath = "$HOME\spicetify-cli"
#endregion Variables

#region Functions
function Write-Success {
  [CmdletBinding()]
  param ()
  process {
    Write-Host -Object ' > OK' -ForegroundColor 'Green'
  }
}

function Write-Unsuccess {
  [CmdletBinding()]
  param ()
  process {
    Write-Host -Object ' > ERROR' -ForegroundColor 'Red'
  }
}

function Test-Admin {
  [CmdletBinding()]
  param ()
  begin {
    Write-Host -Object "Checking if the script is not being run as administrator..." -NoNewline
  }
  process {
    $currentUser = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    -not $currentUser.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  }
}

function Test-PowerShellVersion {
  [CmdletBinding()]
  param ()
  begin {
    $PSMinVersion = [version]'5.1'
  }
  process {
    Write-Host -Object 'Checking if your PowerShell version is compatible...' -NoNewline
    $PSVersionTable.PSVersion -ge $PSMinVersion
  }
}

function Move-OldSpicetifyFolder {
  [CmdletBinding()]
  param ()
  process {
    if (Test-Path -Path $spicetifyOldFolderPath) {
      Write-Host -Object 'Moving the old spicetify folder...' -NoNewline
      Copy-Item -Path "$spicetifyOldFolderPath\*" -Destination $spicetifyFolderPath -Recurse -Force
      Remove-Item -Path $spicetifyOldFolderPath -Recurse -Force
      Write-Success
    }
  }
}

function Get-Spicetify {
  [CmdletBinding()]
  param ()
  begin {
    if ($env:PROCESSOR_ARCHITECTURE -eq 'AMD64') {
      $architecture = 'x64'
    }
    elseif ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
      $architecture = 'arm64'
    }
    else {
      $architecture = 'x32'
    }
    if ($v) {
      if ($v -match '^\d+\.\d+\.\d+$') {
        $targetVersion = $v
      }
      else {
        Write-Warning -Message "You have specified an invalid spicetify version: $v `nThe version must be in the following format: 1.2.3"
        Pause
        exit
      }
    }
    else {
      Write-Host -Object 'Fetching the latest spicetify version...' -NoNewline
      $latestRelease = Invoke-RestMethod -Uri 'https://api.github.com/repos/spicetify/cli/releases/latest'
      $targetVersion = $latestRelease.tag_name -replace 'v', ''
      Write-Success
    }
    $archivePath = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "spicetify.zip")
  }
  process {
    Write-Host -Object "Downloading spicetify v$targetVersion..." -NoNewline
    $Parameters = @{
      Uri            = "https://github.com/spicetify/cli/releases/download/v$targetVersion/spicetify-$targetVersion-windows-$architecture.zip"
      UseBasicParsin = $true
      OutFile        = $archivePath
    }
    Invoke-WebRequest @Parameters
    Write-Success
  }
  end {
    $archivePath
  }
}

# Name of the per-user environment registry key that holds the PATH value.
$userEnvironmentKeyName = 'Environment'

<#
  The user PATH is written through the registry on purpose: the PATH must keep its
  REG_EXPAND_SZ type so %NAME% references stay expandable.

  [Environment]::GetEnvironmentVariable('PATH', 'User') returns the value with the
  %NAME% references already expanded, and [Environment]::SetEnvironmentVariable()
  stores the value as REG_SZ. Writing that pair back freezes every %NAME% entry into a
  literal path and drops the expandable type, so a later change of the referenced
  variable has no effect any more. `setx PATH` is even worse: it truncates the value
  at 1024 characters.

  Read the raw value with RegistryValueOptions::DoNotExpandEnvironmentNames, compare the
  entries the way Windows sees them (expanded for REG_EXPAND_SZ, literal for REG_SZ),
  write the raw value back with the value's own RegistryValueKind and broadcast
  WM_SETTINGCHANGE. Open the key with
  Registry::CurrentUser.OpenSubKey($name, $true): Get-Item returns a read-only handle.

  Users who manage their PATH themselves can set SPICETIFY_INSTALL_NO_MODIFY_PATH=1
  to skip this step.
#>
function Get-UserPathValue {
  [CmdletBinding()]
  param ()
  process {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($userEnvironmentKeyName, $false)
    if (-not $key -or -not ($key.GetValueNames() -contains 'Path')) {
      return @{ Value = $null; Kind = $null }
    }
    $result = @{
      Value = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      Kind  = $key.GetValueKind('Path')
    }
    $key.Dispose()
    $result
  }
}

function Set-UserPathValue {
  [CmdletBinding()]
  param (
    [Parameter(Mandatory = $true)] [string] $Value,
    [Parameter(Mandatory = $true)] [Microsoft.Win32.RegistryValueKind] $Kind
  )
  process {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($userEnvironmentKeyName, $true)
    if (-not $key) {
      throw 'Cannot open the user Environment registry key for writing'
    }
    $key.SetValue('Path', $Value, $Kind)
    $key.Dispose()
  }
}

function Send-EnvironmentChange {
  [CmdletBinding()]
  param ()
  begin {
    $signature = @(
      'using System;'
      'using System.Runtime.InteropServices;'
      'public static class SpicetifyEnvironment {'
      '  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]'
      '  public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);'
      '}'
    ) -join "`n"
  }
  process {
    try {
      if (-not ([System.Management.Automation.PSTypeName] 'SpicetifyEnvironment').Type) {
        Add-Type -TypeDefinition $signature -ErrorAction Stop
      }
      $result = [UIntPtr]::Zero
      [SpicetifyEnvironment]::SendMessageTimeout([IntPtr] 0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref] $result) | Out-Null
    }
    catch {
      # Broadcasting is best effort: a failure must not abort the installation.
    }
  }
}

function Get-PathEntryKey {
  [CmdletBinding()]
  param (
    [AllowEmptyString()] [string] $Entry,
    [bool] $Expand = $true
  )
  process {
    # A REG_SZ value is not expanded by Windows, so its %NAME% references are literal text.
    $key = $Entry
    if ($Expand) {
      $key = [Environment]::ExpandEnvironmentVariables($Entry)
    }
    # "C:\" is the root of a drive, "C:" is the current directory on that drive: keep them apart.
    if ($key -match '^[A-Za-z]:\\$') {
      return $key
    }
    $key.TrimEnd('\')
  }
}

function Update-PathEntries {
  [CmdletBinding()]
  param (
    [AllowEmptyString()] [string] $Path,
    [string[]] $Remove = @(),
    [string] $Add = '',
    [bool] $Expand = $true
  )
  process {
    $removal = @()
    foreach ($entry in $Remove) {
      if ($entry) {
        $removal += Get-PathEntryKey -Entry $entry -Expand $Expand
      }
    }

    $addition = ''
    if ($Add) {
      $addition = Get-PathEntryKey -Entry $Add -Expand $Expand
    }

    $kept = New-Object 'System.Collections.Generic.List[string]'
    foreach ($entry in ($Path -split ';')) {
      if (-not $entry) {
        continue
      }
      $key = Get-PathEntryKey -Entry $entry -Expand $Expand
      if ($removal -contains $key) {
        continue
      }
      $duplicated = $false
      foreach ($existing in $kept) {
        if ((Get-PathEntryKey -Entry $existing -Expand $Expand) -eq $key) {
          $duplicated = $true
          break
        }
      }
      if (-not $duplicated) {
        $kept.Add($entry)
      }
    }

    if ($addition) {
      $present = $false
      foreach ($existing in $kept) {
        if ((Get-PathEntryKey -Entry $existing -Expand $Expand) -eq $addition) {
          $present = $true
          break
        }
      }
      if (-not $present) {
        $kept.Add($Add)
      }
    }

    $kept -join ';'
  }
}

function Add-SpicetifyToPath {
  [CmdletBinding()]
  param ()
  begin {
    Write-Host -Object 'Making spicetify available in the PATH...' -NoNewline
  }
  process {
    if ($env:SPICETIFY_INSTALL_NO_MODIFY_PATH -and $env:SPICETIFY_INSTALL_NO_MODIFY_PATH -ne '0') {
      Write-Host -Object 'skipped (SPICETIFY_INSTALL_NO_MODIFY_PATH is set)' -ForegroundColor 'Yellow'
      return
    }
    try {
      $current = Get-UserPathValue
      $isExpandable = $current.Kind -eq [Microsoft.Win32.RegistryValueKind]::ExpandString
      $newPath = Update-PathEntries -Path $current.Value -Remove @($spicetifyOldFolderPath) -Add $spicetifyFolderPath -Expand $isExpandable
      if ($current.Value -ne $newPath) {
        # Keep the kind the value already has: upgrading a REG_SZ value to REG_EXPAND_SZ would
        # start expanding %NAME% references that were stored literally on purpose.
        $kind = [Microsoft.Win32.RegistryValueKind]::String
        if ($current.Kind -eq [Microsoft.Win32.RegistryValueKind]::ExpandString) {
          $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
        }
        Set-UserPathValue -Value $newPath -Kind $kind
        Send-EnvironmentChange
      }
      # Update the session in place so entries that only exist in the process PATH, such as an
      # activated virtual environment, survive; the legacy folder is dropped on the way.
      $env:PATH = Update-PathEntries -Path $env:PATH -Remove @($spicetifyOldFolderPath) -Add $spicetifyFolderPath -Expand $false
      Write-Success
    }
    catch {
      Write-Unsuccess
      Write-Warning -Message "spicetify was installed, but the PATH was not updated: $($_.Exception.Message)"
      Write-Warning -Message 'Add the spicetify folder to the user PATH manually: System Properties -> Environment Variables.'
      Write-Warning -Message "Folder: $spicetifyFolderPath"
    }
  }
}

function Install-Spicetify {
  [CmdletBinding()]
  param ()
  begin {
    Write-Host -Object 'Installing spicetify...'
  }
  process {
    $archivePath = Get-Spicetify
    Write-Host -Object 'Extracting spicetify...' -NoNewline
    Expand-Archive -Path $archivePath -DestinationPath $spicetifyFolderPath -Force
    Write-Success
    Add-SpicetifyToPath
  }
  end {
    Remove-Item -Path $archivePath -Force -ErrorAction 'SilentlyContinue'
    Write-Host -Object 'spicetify was successfully installed!' -ForegroundColor 'Green'
  }
}
#endregion Functions

#region Main
#region Checks
if (-not (Test-PowerShellVersion)) {
  Write-Unsuccess
  Write-Warning -Message 'PowerShell 5.1 or higher is required to run this script'
  Write-Warning -Message "You are running PowerShell $($PSVersionTable.PSVersion)"
  Write-Host -Object 'PowerShell 5.1 install guide:'
  Write-Host -Object 'https://learn.microsoft.com/skypeforbusiness/set-up-your-computer-for-windows-powershell/download-and-install-windows-powershell-5-1'
  Write-Host -Object 'PowerShell 7 install guide:'
  Write-Host -Object 'https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows'
  Pause
  exit
}
else {
  Write-Success
}
if (-not (Test-Admin)) {
  Write-Unsuccess
  Write-Warning -Message "The script was run as administrator. This can result in problems with the installation process or unexpected behavior. Do not continue if you do not know what you are doing."
  $Host.UI.RawUI.Flushinputbuffer()
  $choices = [System.Management.Automation.Host.ChoiceDescription[]] @(
    (New-Object System.Management.Automation.Host.ChoiceDescription '&Yes', 'Abort installation.'),
    (New-Object System.Management.Automation.Host.ChoiceDescription '&No', 'Resume installation.')
  )
  $choice = $Host.UI.PromptForChoice('', 'Do you want to abort the installation process?', $choices, 0)
  if ($choice -eq 0) {
    Write-Host -Object 'spicetify installation aborted' -ForegroundColor 'Yellow'
    Pause
    exit
  }
}
else {
  Write-Success
}
#endregion Checks

#region Spicetify
$installedSpicetify = Join-Path -Path $spicetifyFolderPath -ChildPath 'spicetify.exe'
if (-not (Test-Path -LiteralPath $installedSpicetify -PathType Leaf)) {
  $installedCommand = Get-Command -Name 'spicetify' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($installedCommand) {
    $installedSpicetify = $installedCommand.Source
  }
  else {
    $installedSpicetify = $null
  }
}

if ($installedSpicetify) {
  $Host.UI.RawUI.Flushinputbuffer()
  $choices = [System.Management.Automation.Host.ChoiceDescription[]] @(
    (New-Object System.Management.Automation.Host.ChoiceDescription '&Yes', 'Run spicetify update.'),
    (New-Object System.Management.Automation.Host.ChoiceDescription '&No', 'Continue with installation.')
  )
  $choice = $Host.UI.PromptForChoice('', 'Spicetify is already installed. Do you want to fix your installation?', $choices, 0)
  if ($choice -eq 0) {
    & $installedSpicetify update
    if ($LASTEXITCODE -ne 0) {
      throw "Spicetify update failed with exit code $LASTEXITCODE."
    }
    return
  }
}

Move-OldSpicetifyFolder
Install-Spicetify
Write-Host -Object "`nRun" -NoNewline
Write-Host -Object ' spicetify -h ' -NoNewline -ForegroundColor 'Cyan'
Write-Host -Object 'to get started'
#endregion Spicetify

#region Marketplace
$Host.UI.RawUI.Flushinputbuffer()
$choices = [System.Management.Automation.Host.ChoiceDescription[]] @(
    (New-Object System.Management.Automation.Host.ChoiceDescription "&Yes", "Install Spicetify Marketplace."),
    (New-Object System.Management.Automation.Host.ChoiceDescription "&No", "Do not install Spicetify Marketplace.")
)
$choice = $Host.UI.PromptForChoice('', "`nDo you also want to install Spicetify Marketplace? It will become available within the Spotify client, where you can easily install themes and extensions.", $choices, 0)
if ($choice -eq 1) {
  Write-Host -Object 'spicetify Marketplace installation aborted' -ForegroundColor 'Yellow'
}
else {
  Write-Host -Object 'Starting the spicetify Marketplace installation script..'
  $Parameters = @{
    Uri             = 'https://raw.githubusercontent.com/spicetify/spicetify-marketplace/main/resources/install.ps1'
    UseBasicParsing = $true
  }
  Invoke-WebRequest @Parameters | Invoke-Expression
}
#endregion Marketplace
#endregion Main
