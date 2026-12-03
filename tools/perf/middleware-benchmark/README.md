# Non-web middleware benchmark

This development-only BenchmarkDotNet project measures the actual Velvetfin
middleware's early return for non-web GET and HEAD requests, alongside its
no-op downstream delegate. It uses an initialized plugin and host settings;
the setup checks that 1,000 non-web requests cause no network-policy reads.
It does not measure Jellyfin end-to-end, network latency or the owner's NAS.

Build the exact plugin candidate first, then set `VelvetfinBenchmarkPluginDll`
to its absolute path and `VELVETFIN_BENCH_EXPECTED_DLL_SHA256` to its SHA-256.
The project references that DLL without rebuilding production code; each
BenchmarkDotNet process verifies the loaded DLL hash before measuring it.

Example from the repository root in PowerShell:

```powershell
$env:VelvetfinBenchmarkPluginDll = (Resolve-Path 'plugin/src/Jellyfin.Plugin.Velvetfin/bin/Release/net10.0/Jellyfin.Plugin.Velvetfin.dll').Path
$env:VELVETFIN_BENCH_EXPECTED_DLL_SHA256 = (Get-FileHash -Algorithm SHA256 $env:VelvetfinBenchmarkPluginDll).Hash
dotnet restore tools/perf/middleware-benchmark/MiddlewareBenchmark.csproj --locked-mode
dotnet build tools/perf/middleware-benchmark/MiddlewareBenchmark.csproj -c Release --no-restore
$middlewareBenchmarkOutput = Join-Path (Get-Location).Path '.test-results/middleware-benchmark'
Push-Location tools/perf/middleware-benchmark
try {
    dotnet bin/Release/net10.0/MiddlewareBenchmark.dll --filter '*' --artifacts $middlewareBenchmarkOutput --exporters json
} finally {
    Pop-Location
}
```

Run from the benchmark directory so BenchmarkDotNet uses its local solution.
The local solution keeps copies in other worktrees out of its project search.
Use the full `--filter '*'` run for release evidence. Check that its JSON report
contains results for all three cases. The command exits with status 1 if the
benchmark fails, a selected case has no measurement, or a measured non-web
case misses the 1,000 ns or zero-allocation limit.

Record the candidate source and DLL identities and verify they did not change
during the run. A passing local result does not establish the 1 µs budget on
another CPU or substitute for the actual NAS measurements.
