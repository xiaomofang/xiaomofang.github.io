# Publish to https://xiaomofang.github.io
$ErrorActionPreference = "Stop"

$gh = "C:\Program Files\GitHub CLI\gh.exe"
if (-not (Test-Path $gh)) {
    $gh = "$env:LOCALAPPDATA\Programs\GitHub CLI\gh.exe"
}
if (-not (Test-Path $gh)) {
    Write-Host "GitHub CLI not found. Install from https://cli.github.com/" -ForegroundColor Red
    exit 1
}

& $gh auth status 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Please login first:" -ForegroundColor Yellow
    Write-Host "  & `"$gh`" auth login" -ForegroundColor Cyan
    exit 1
}

Set-Location $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js is required to sync homepage cards and the article archive."
}
node .\tools\sync-post-stats.js
if ($LASTEXITCODE -ne 0) {
    throw "Homepage card sync failed. Fix the reported article metadata and retry."
}

if (-not (Test-Path ".git")) {
    git init
    git config user.name "xiaomofang"
    git config user.email "2206635207@qq.com"
}

git add .
$status = git status --porcelain
if ($status) {
    $msg = $args[0]
    if (-not $msg) { $msg = "chore: update site content" }
    git commit -m $msg
}

git branch -M main

$repo = "myblog-codes"
$remote = git remote get-url origin 2>$null
if (-not $remote) {
    & $gh repo create $repo --public --source=. --remote=origin --push
} else {
    git push -u origin main
}

Write-Host ""
Write-Host "Published → https://xiaomofang.github.io" -ForegroundColor Green
