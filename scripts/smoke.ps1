<#
.SYNOPSIS
  Post-deploy smoke check (plan B6); PowerShell twin of smoke.sh for IIS hosts.
.EXAMPLE
  pwsh scripts/smoke.ps1 [-AirGapped] [-EnvPath <path>] https://host/kb/
.NOTES
  -EnvPath overrides the environment file location (a path starting with / is taken from the
  site origin, otherwise relative to the URL). The optional AI_AGENT_SMOKE_KEY environment
  variable is sent as a Bearer token to GET <endpoint>/models and is never printed.
  Works on PowerShell 7 and Windows PowerShell 5.1. Exit code 1 if any check FAILs.
#>
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Url,
  [switch]$AirGapped,
  [string]$EnvPath = ''
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not $Url.EndsWith('/')) { $Url += '/' }
$origin = ([Uri]$Url).GetLeftPart([UriPartial]::Authority)
$script:fails = 0
function Pass($m) { Write-Output "PASS  $m" }
function Skip($m) { Write-Output "SKIP  $m" }
function Fail($m) { Write-Output "FAIL  $m"; $script:fails++ }

# Returns @{ Code; Headers; Content }; never throws on HTTP error statuses.
function Fetch([string]$Uri, [string]$Method = 'GET', $Headers = @{}) {
  $p = @{ Uri = $Uri; Method = $Method; Headers = $Headers; UseBasicParsing = $true; TimeoutSec = 20 }
  if ($PSVersionTable.PSVersion.Major -ge 7) { $p.SkipHttpErrorCheck = $true }
  try {
    $r = Invoke-WebRequest @p
  } catch {
    $r = $_.Exception.Response
    if (-not $r) { return @{ Code = 0; Headers = @{}; Content = '' } }
    $h = @{}
    foreach ($k in $r.Headers.AllKeys) { $h[$k] = $r.Headers[$k] }
    return @{ Code = [int]$r.StatusCode; Headers = $h; Content = '' }
  }
  return @{ Code = [int]$r.StatusCode; Headers = $r.Headers; Content = [string]$r.Content }
}
function Hdr($r, [string]$name) {
  foreach ($k in $r.Headers.Keys) { if ($k -ieq $name) { return (@($r.Headers[$k]) -join ', ') } }
  return ''
}

# 1. index.json
$idxUrl = "${Url}ai-agent/index.json"
$r = Fetch $idxUrl
$cc = Hdr $r 'Cache-Control'
$idx = $null
if ($r.Code -ne 200) { Fail "index.json: HTTP $($r.Code) ($idxUrl)" }
elseif ($cc -notmatch 'no-cache') { Fail "index.json: Cache-Control is '$cc', expected no-cache" }
else { Pass "index.json: 200, Cache-Control: $cc" }
if ($r.Code -eq 200) { try { $idx = $r.Content | ConvertFrom-Json } catch { $idx = $null } }

# 2. hashed files
if ($idx) {
  $names = @($idx.manifest, $idx.chunks) | Where-Object { $_ }
  if (-not $names) { Fail 'hashed files: index.json names no manifest/chunks file' }
  foreach ($n in $names) {
    $h = Fetch "${Url}ai-agent/$n"
    if ($h.Code -eq 200) { Pass "hashed file ${n}: 200" } else { Fail "hashed file ${n}: HTTP $($h.Code)" }
  }
} elseif ($r.Code -eq 200) { Fail 'hashed files: index.json is not valid JSON' }
else { Skip 'hashed files: index.json unavailable' }

# 3. environment file
if (-not $EnvPath) { $envUrl = "${Url}_env/ai-agent.env.json" }
elseif ($EnvPath.StartsWith('/')) { $envUrl = "$origin$EnvPath" }
else { $envUrl = "$Url$EnvPath" }
$e = Fetch $envUrl
$envOk = $false
$envObj = $null
$cc = Hdr $e 'Cache-Control'
if ($e.Code -ne 200) { Fail "environment file: HTTP $($e.Code) ($envUrl)" }
elseif ($cc -notmatch 'no-cache') { Fail "environment file: Cache-Control is '$cc', expected no-cache" }
else {
  Pass "environment file: 200, Cache-Control: $cc"
  try { $envObj = $e.Content | ConvertFrom-Json } catch { $envObj = $null }
  $cli = $null
  if (Get-Command node -ErrorAction SilentlyContinue) {
    $cands = @(
      (Join-Path $PSScriptRoot '../packages/docusaurus-plugin-ai-agent/lib/cli.js'),
      (Join-Path $PSScriptRoot '../node_modules/docusaurus-plugin-ai-agent/lib/cli.js')
    )
    $cli = $cands | Where-Object { Test-Path $_ } | Select-Object -First 1
  }
  if ($cli) {
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("smoke-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
      $f = Join-Path $tmp 'ai-agent.env.json'
      [IO.File]::WriteAllText($f, $e.Content, (New-Object Text.UTF8Encoding($false)))
      # Windows PowerShell 5.1 turns native stderr into a terminating error under 'Stop'.
      # Relax it around the call and rely on $LASTEXITCODE.
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = 'Continue'
      try { $out = & node $cli validate-env $f 2>&1 | Out-String }
      finally { $ErrorActionPreference = $prevEap }
      if ($LASTEXITCODE -eq 0) { Pass 'environment file validates (validate-env)'; $envOk = $true }
      else { Fail ("environment file does not validate: " + ($out -replace '\s+', ' ').Trim()) }
    } finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
  } else {
    $schema = if ($envObj) { $envObj.schema } else { $null }
    if ($schema -eq 'ai-agent.env/v1') {
      Pass 'environment file: schema is ai-agent.env/v1 (full validation skipped: validate-env CLI not available)'
      $envOk = $true
    } else { Fail "environment file: schema is '$schema', expected ai-agent.env/v1 (or invalid JSON)" }
  }
}

# 4. proxy checks
$enabled = $false; $endpoint = ''
if ($envOk -and $envObj -and $envObj.ai) {
  $enabled = ($envObj.ai.enabled -eq $true)
  if ($envObj.ai.endpoint) { $endpoint = ([string]$envObj.ai.endpoint).TrimEnd('/') }
}
if ($AirGapped) { Skip 'proxy checks: --air-gapped' }
elseif (-not $envOk) { Skip 'proxy checks: environment file unavailable' }
elseif (-not $enabled) { Skip 'proxy checks: ai.enabled is not true (air-gapped)' }
elseif (-not $endpoint) { Skip 'proxy checks: no ai.endpoint set' }
else {
  $pre = Fetch "$endpoint/chat/completions" 'OPTIONS' @{
    'Origin' = $origin
    'Access-Control-Request-Method' = 'POST'
    'Access-Control-Request-Headers' = 'authorization,content-type'
  }
  $acao = Hdr $pre 'Access-Control-Allow-Origin'
  if ($pre.Code -lt 200 -or $pre.Code -ge 300) { Fail "CORS preflight: HTTP $($pre.Code) from $endpoint/chat/completions" }
  elseif ($acao -ne '*' -and $acao -ne $origin) { Fail "CORS preflight: Access-Control-Allow-Origin is '$acao', expected $origin or *" }
  else { Pass "CORS preflight: $($pre.Code), Access-Control-Allow-Origin: $acao" }

  $hdrs = @{ 'Origin' = $origin }
  $keyNote = '(no AI_AGENT_SMOKE_KEY set)'
  if ($env:AI_AGENT_SMOKE_KEY) { $hdrs['Authorization'] = "Bearer $($env:AI_AGENT_SMOKE_KEY)"; $keyNote = '(key sent)' }
  $m = Fetch "$endpoint/models" 'GET' $hdrs
  if ($m.Code -eq 200) { Pass 'GET /models: 200' } else { Fail "GET /models: HTTP $($m.Code) $keyNote" }
}

if ($script:fails -gt 0) { Write-Output "Smoke check FAILED ($($script:fails) failing)"; exit 1 }
Write-Output 'Smoke check passed'
