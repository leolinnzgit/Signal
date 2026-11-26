param(
    [string]$Endpoint = "",
    [string]$SitePath = "C:\sites\SignalHost"
)

$ErrorActionPreference = "Stop"
$configPath = Join-Path $SitePath "appsettings.Production.json"
if (-not (Test-Path -LiteralPath $SitePath -PathType Container)) { throw "The Signal IIS directory was not found at $SitePath." }
Write-Host "Configure Azure AI Document Intelligence (PDF Reader Support) for Signal." -ForegroundColor Cyan
Write-Host "Copy the Endpoint and Key 1 from your Azure AI Document Intelligence resource's Keys and Endpoint page."
Write-Host "The key is hidden and saved only in private IIS settings."

if ([string]::IsNullOrWhiteSpace($Endpoint)) { $Endpoint = Read-Host "Azure Document Intelligence endpoint (https://<resource>.cognitiveservices.azure.com/)" }
$Endpoint = $Endpoint.Trim().TrimEnd('/') + '/'
$docUri = $null
if (-not [Uri]::TryCreate($Endpoint, [UriKind]::Absolute, [ref]$docUri) -or $docUri.Scheme -ne 'https' `
    -or -not $docUri.IsDefaultPort -or $docUri.UserInfo -or $docUri.Query -or $docUri.Fragment `
    -or $docUri.AbsolutePath -ne '/' -or -not $docUri.Host.EndsWith('.cognitiveservices.azure.com', [StringComparison.OrdinalIgnoreCase])) {
    throw "Use the HTTPS .cognitiveservices.azure.com endpoint of your Azure AI Document Intelligence resource."
}

$secureKey = Read-Host "Azure Document Intelligence Key 1" -AsSecureString
$keyPointer = [IntPtr]::Zero
try {
    $keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
    $docKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer).Trim()
    if ($docKey.Length -lt 20 -or $docKey.Length -gt 256 -or $docKey -match '\s') {
        throw "Copy the complete Azure Document Intelligence resource key."
    }

    try {
        $null = Invoke-RestMethod -Method Get `
            -Uri ($Endpoint + 'documentintelligence/info?api-version=2024-11-30') `
            -Headers @{ 'Ocp-Apim-Subscription-Key' = $docKey } `
            -TimeoutSec 20 `
            -MaximumRedirection 0
    } catch {
        throw "Azure could not validate the Document Intelligence key and endpoint. Private settings were not changed."
    }

    $configuration = if (Test-Path -LiteralPath $configPath -PathType Leaf) {
        Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    } else { [pscustomobject]@{} }

    $configuration | Add-Member -NotePropertyName AzureDocumentIntelligence -NotePropertyValue ([pscustomobject]@{
        Endpoint = $Endpoint
        Key      = $docKey
    }) -Force

    $temporaryPath = "$configPath.tmp"
    [IO.File]::WriteAllText($temporaryPath, ($configuration | ConvertTo-Json -Depth 30) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $temporaryPath -Destination $configPath -Force

    $webConfigPath = Join-Path $SitePath 'web.config'
    if (Test-Path -LiteralPath $webConfigPath -PathType Leaf) { (Get-Item -LiteralPath $webConfigPath).LastWriteTime = Get-Date }
    Write-Host "Azure AI Document Intelligence is configured. Refresh Signal to enable PDF reading inside Signal Reader." -ForegroundColor Green
} finally {
    if ($keyPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer) }
    $docKey = $null
    $secureKey = $null
}
