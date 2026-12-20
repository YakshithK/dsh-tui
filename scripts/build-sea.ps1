param(
    [string]$Node = (Get-Command node).Source
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content (Join-Path $root "VERSION") -Raw).Trim()
$main = Get-Content (Join-Path $root "main.mjs") -Raw
$fallback = "let version = `"$version`";"
if ($main -notlike "*$fallback*") {
    throw "main.mjs does not declare the VERSION fallback ($fallback); update it before building"
}

$work = Join-Path $root "build\sea"
$src = Join-Path $work "src"
$dist = Join-Path $root "dist"
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $src, $dist | Out-Null

Copy-Item (Join-Path $root "*.mjs") $src
Copy-Item (Join-Path $root "VERSION") $src

Push-Location $work
try {
    & npx --yes esbuild@0.24.0 (Join-Path $src "main.mjs") --bundle --platform=node --format=cjs --target=node22 --outfile=bundle.cjs
    if ($LASTEXITCODE -ne 0) { throw "esbuild failed" }

    @{ main = "bundle.cjs"; output = "sea-prep.blob"; disableExperimentalSEAWarning = $true } |
        ConvertTo-Json | Set-Content sea-config.json -Encoding ascii

    & $Node --experimental-sea-config sea-config.json
    if ($LASTEXITCODE -ne 0) { throw "sea blob failed" }

    $exe = Join-Path $dist "dsh-tui.exe"
    Copy-Item $Node $exe -Force

    & npx --yes postject $exe NODE_SEA_BLOB sea-prep.blob --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
    if ($LASTEXITCODE -ne 0) { throw "postject failed" }
} finally {
    Pop-Location
}

& $exe --version
if ($LASTEXITCODE -ne 0) { throw "built exe failed --version" }
Get-FileHash $exe -Algorithm SHA256 | Select-Object Hash, Path
