#!/usr/bin/env powershell
# MongoDB PATH Setup Script
# Adds the installed MongoDB bin directory to the user PATH (admin not required).
# Use -Machine from an elevated prompt to update the machine PATH instead.

param(
    [switch]$Force,
    [switch]$Machine
)

Write-Host "`n=================================" -ForegroundColor Cyan
Write-Host "  MongoDB PATH Setup Script" -ForegroundColor Cyan
Write-Host "=================================`n" -ForegroundColor Cyan

function Find-MongodBinary {
    $command = Get-Command mongod -ErrorAction SilentlyContinue
    if ($command -and $command.Source) {
        return $command.Source
    }

    $bases = @(
        'C:\Program Files\MongoDB\Server',
        'C:\Program Files (x86)\MongoDB\Server'
    )
    $candidates = @()
    foreach ($base in $bases) {
        if (-not (Test-Path -LiteralPath $base)) { continue }
        $versions = Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue |
            Sort-Object { try { [version]$_.Name } catch { [version]'0.0.0' } } -Descending
        foreach ($version in $versions) {
            $candidate = Join-Path $version.FullName 'bin\mongod.exe'
            if (Test-Path -LiteralPath $candidate) {
                $candidates += $candidate
            }
        }
    }
    return $candidates | Select-Object -First 1
}

$mongoPath = Find-MongodBinary
if (-not $mongoPath) {
    Write-Host "ERROR: MongoDB (mongod.exe) not found!" -ForegroundColor Red
    Write-Host "Please install MongoDB first: https://www.mongodb.com/try/download/community`n" -ForegroundColor Yellow
    exit 1
}

$mongoBinPath = Split-Path -Parent $mongoPath
Write-Host "MongoDB Path Found: $mongoBinPath`n" -ForegroundColor Green

$scope = if ($Machine) { 'Machine' } else { 'User' }
if ($Machine) {
    $isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator
    )
    if (-not $isAdmin) {
        Write-Host "ERROR: -Machine requires Administrator privileges." -ForegroundColor Red
        exit 1
    }
}

$currentPath = [Environment]::GetEnvironmentVariable('PATH', $scope)
$segments = @()
if ($currentPath) {
    $segments = $currentPath.Split(';') | Where-Object { $_ -and $_.Trim() -ne '' }
}

$normalizedTarget = $mongoBinPath.TrimEnd('\').ToLowerInvariant()
$alreadyThere = $segments | Where-Object { $_.TrimEnd('\').ToLowerInvariant() -eq $normalizedTarget }
if ($alreadyThere) {
    Write-Host "SUCCESS: MongoDB is already in $scope PATH!" -ForegroundColor Green
    Write-Host "Test command: mongod --version`n" -ForegroundColor Cyan
    exit 0
}

try {
    $newPath = (@($segments) + $mongoBinPath) -join ';'
    [Environment]::SetEnvironmentVariable('PATH', $newPath, $scope)
    Write-Host "SUCCESS: MongoDB added to $scope PATH!" -ForegroundColor Green
    Write-Host "IMPORTANT: Open a new terminal window for changes to take effect.`n" -ForegroundColor Yellow
    Write-Host "Test command:`n  mongod --version`n" -ForegroundColor Cyan
} catch {
    Write-Host "ERROR: $_`n" -ForegroundColor Red
    exit 1
}
