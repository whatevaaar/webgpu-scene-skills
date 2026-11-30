# install.ps1 — enlaza las skills a ~/.claude/skills mediante junctions de directorio.
# Las junctions NO requieren admin ni modo desarrollador (a diferencia de los symlinks).
# Re-ejecutable: recrea los enlaces si ya existen.

$ErrorActionPreference = 'Stop'

$source = $PSScriptRoot
$skillsDir = Join-Path $env:USERPROFILE '.claude\skills'
$skills = @('scene-spec', 'scene-build', 'scene-verify')

if (-not (Test-Path $skillsDir)) {
    New-Item -ItemType Directory -Path $skillsDir -Force | Out-Null
    Write-Host "Creado $skillsDir"
}

foreach ($name in $skills) {
    $target = Join-Path $source $name
    $link = Join-Path $skillsDir $name

    if (-not (Test-Path $target)) {
        Write-Warning "No existe la skill fuente: $target (se omite)"
        continue
    }

    if (Test-Path $link) {
        $item = Get-Item $link -Force
        if ($item.LinkType) {
            # Es un enlace/junction existente: quítalo para recrearlo.
            $item.Delete()
        } else {
            Write-Warning "$link existe y NO es un enlace (carpeta real). Se omite para no borrar datos."
            continue
        }
    }

    New-Item -ItemType Junction -Path $link -Target $target | Out-Null
    Write-Host "Enlazado  $name  ->  $target"
}

# --- Dependencias del tooling de verificacion/grabacion/export ---
# gate0-metrics.js y record-video.js resuelven node_modules desde la ruta REAL del script
# (el repo de skills), asi que instalarlas aqui las hace resolubles sin NODE_PATH manual.
# puppeteer-core: headless Edge/Chrome. pngjs: lectura de PNG en Gate 0. ffmpeg-static: export a mp4.
if (Get-Command npm -ErrorAction SilentlyContinue) {
    Write-Host ""
    Write-Host "Instalando dependencias del tooling (puppeteer-core, pngjs, ffmpeg-static)..."
    Push-Location $source
    try { npm install puppeteer-core pngjs ffmpeg-static --no-audit --no-fund 2>&1 | Out-Null;
          Write-Host "Dependencias instaladas en $source" }
    catch { Write-Warning "No se pudieron instalar las deps automaticamente: $_. Instalalas a mano con 'npm i puppeteer-core pngjs ffmpeg-static' en $source" }
    finally { Pop-Location }
} else {
    Write-Warning "npm no esta en PATH: instala 'puppeteer-core pngjs ffmpeg-static' manualmente en $source para el tooling de scene-verify."
}

# --- Agente(s) operador(es): copia agents/*.md a ~/.claude/agents/ ---
# Los agentes son archivos sueltos (no directorios), asi que se COPIAN (re-ejecuta install para
# actualizar). El agente 'scene-smith' opera las 3 skills (spec->build->verify) desde su contexto.
$agentsSrc = Join-Path $source 'agents'
$agentsDir = Join-Path $env:USERPROFILE '.claude\agents'
if (Test-Path $agentsSrc) {
    if (-not (Test-Path $agentsDir)) { New-Item -ItemType Directory -Path $agentsDir -Force | Out-Null }
    foreach ($a in (Get-ChildItem -Path $agentsSrc -Filter '*.md' -File)) {
        Copy-Item $a.FullName (Join-Path $agentsDir $a.Name) -Force
        Write-Host "Agente    $($a.BaseName)  ->  $(Join-Path $agentsDir $a.Name)  (copia)"
    }
}

Write-Host ""
Write-Host "Listo. Reinicia Claude Code (o abre una sesion nueva) y usa:"
Write-Host "  /scene-spec    disenar el spec de la escena (drill-down)"
Write-Host "  /scene-build   generar el index.html WebGPU"
Write-Host "  /scene-verify  pasar los gates (critic visual + perf)"
