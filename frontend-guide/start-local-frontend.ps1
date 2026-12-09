# Serve the existing frontend with a process-only local Supabase configuration.
# Nothing in Frontend/js/core/config.js, Backend/.env, or the cloud project is edited.
$ErrorActionPreference = 'Stop'

$frontend = Join-Path $PSScriptRoot 'Frontend'
$python = Join-Path (Split-Path $PSScriptRoot -Parent) 'Backend\.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $frontend -PathType Container)) {
    throw "Frontend directory not found: $frontend"
}
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    throw "Backend virtual environment not found: $python"
}

$prompted = [string]::IsNullOrWhiteSpace($env:KRATOS_LOCAL_ANON_KEY)
if ($prompted) {
    $secure = Read-Host 'Enter the LOCAL Supabase anon/publishable key' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
        $env:KRATOS_LOCAL_ANON_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

try {
    if ([string]::IsNullOrWhiteSpace($env:KRATOS_LOCAL_ANON_KEY) -or
        $env:KRATOS_LOCAL_ANON_KEY.StartsWith('sb_secret_') -or
        ($env:SUPABASE_SERVICE_ROLE_KEY -and
         $env:KRATOS_LOCAL_ANON_KEY -eq $env:SUPABASE_SERVICE_ROLE_KEY)) {
        throw 'Enter a LOCAL anon/publishable key, never a service-role key.'
    }

    $server = @'
import http.server
import json
import os
import sys
from urllib.parse import urlsplit

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        # A previously cached assessment module must not receive a 304.
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        return super().send_head()

    def do_GET(self):
        if urlsplit(self.path).path == "/js/core/config.js":
            source = "\n".join([
                'export const SUPABASE_URL = "http://127.0.0.1:54321";',
                "export const SUPABASE_PUBLISHABLE_KEY = " +
                json.dumps(os.environ["KRATOS_LOCAL_ANON_KEY"]) + ";",
                'export const API_BASE = "http://127.0.0.1:8000/api";',
                "export const USE_MOCK = false;",
            ]).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(source)))
            self.end_headers()
            self.wfile.write(source)
        else:
            super().do_GET()

os.chdir(sys.argv[1])
port = int(os.environ.get("KRATOS_LOCAL_FRONTEND_PORT", "5500"))
with http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
    print(f"Serving local frontend at http://127.0.0.1:{port}/ (Ctrl+C to stop)", flush=True)
    server.serve_forever()
'@
    # Windows PowerShell 5.1 strips quotes inside native -c arguments.
    # Send the program over stdin so its JS string literals stay intact.
    $server | & $python -u - $frontend
    if ($LASTEXITCODE -ne 0) {
        throw "Local frontend server exited with code $LASTEXITCODE"
    }
} finally {
    if ($prompted) {
        Remove-Item Env:\KRATOS_LOCAL_ANON_KEY -ErrorAction SilentlyContinue
    }
}
