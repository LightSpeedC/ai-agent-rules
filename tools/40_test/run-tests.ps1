# tests/ のテストを node と bun の両方で全件実行する。
$ErrorActionPreference = 'Stop'

# 対象は絶対パスで渡す。省くと node --test がカレント配下を探して、テストでないファイルまで実行する
$testsDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../tests')).Path
if (-not $testsDir) { throw 'tests フォルダが見つかりません' }

# 試験が本物の設定・記録に書いていないかを、前後で比べる (課題 i261227-01)
$realPlaces = Join-Path $PSScriptRoot 'real-places.ts'
$tmpDir = Join-Path $PSScriptRoot '../../tmp'
New-Item -ItemType Directory -Force $tmpDir | Out-Null
$snapshot = Join-Path $tmpDir "real-places-$PID.json"

try {
	node $realPlaces save $snapshot
	if ($LASTEXITCODE -ne 0) { throw '本物の置き場の控えを取れません' }

	Write-Host '=== node --test ==='
	node --test $testsDir
	$nodeExit = $LASTEXITCODE

	$bunExit = 0
	if (Get-Command bun -ErrorAction SilentlyContinue) {
		Write-Host '=== bun test ==='
		bun test $testsDir
		$bunExit = $LASTEXITCODE
	} else {
		Write-Host 'bun が入っていないため、bun test は飛ばします。'
	}

	Write-Host '=== 本物の置き場の比較 ==='
	node $realPlaces compare $snapshot
	$realExit = $LASTEXITCODE
} finally {
	Remove-Item -LiteralPath $snapshot -ErrorAction SilentlyContinue
}

if ($nodeExit -ne 0 -or $bunExit -ne 0 -or $realExit -ne 0) { exit 1 }
exit 0
