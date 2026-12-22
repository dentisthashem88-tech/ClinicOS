<#
  ClinicOS - ETA e-invoice signer (runs on the clinic computer that has the eSeal USB token).
  ClinicOS (in the browser) sends the serialized invoice here; this signs it with the token's certificate
  (CAdES-BES, SHA-256, detached, with signing-certificate-v2) and returns the signature.
  The token's PIN is asked by the token's own program (Windows), never by ClinicOS.
  Only https://dentisthashem88-tech.github.io may use it, and it listens on this computer only.
  Run:  right-click start-signer.cmd  ->  Run   (keep the window open while sending e-invoices)
#>
param([int]$Port = 7789, [string]$Thumbprint = "")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Security
$Allowed = @("https://dentisthashem88-tech.github.io", "http://localhost:8765")

function Get-SigningCert {
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store("My", "CurrentUser")
  $store.Open("ReadOnly")
  $certs = $store.Certificates | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) }
  $store.Close()
  if ($Thumbprint) { $certs = $certs | Where-Object { $_.Thumbprint -eq $Thumbprint.ToUpper().Replace(" ", "") } }
  $certs = @($certs)
  if ($certs.Count -eq 0) { throw "No valid certificate with a private key was found. Plug in the token and make sure its program is installed." }
  if ($certs.Count -gt 1 -and -not $Thumbprint) {
    Write-Host "More than one certificate found. Choose one:" -ForegroundColor Yellow
    for ($i = 0; $i -lt $certs.Count; $i++) { Write-Host ("  [{0}] {1}  (until {2:yyyy-MM-dd})  {3}" -f ($i + 1), $certs[$i].Subject, $certs[$i].NotAfter, $certs[$i].Thumbprint) }
    $n = [int](Read-Host "Number")
    return $certs[$n - 1]
  }
  return $certs[0]
}

# ---- minimal DER helpers for the signing-certificate-v2 attribute ----
function DerLen([int]$n) {
  if ($n -lt 128) { return ,([byte[]]@($n)) }
  $b = [BitConverter]::GetBytes($n); [Array]::Reverse($b)                 # big-endian, then drop the leading zero bytes only
  $i = 0; while ($b[$i] -eq 0) { $i++ }
  $b = [byte[]]$b[$i..($b.Length - 1)]
  return ,([byte[]](@(0x80 + $b.Length) + $b))
}
function Der([byte]$tag, [byte[]]$body) { return ,([byte[]](@($tag) + (DerLen $body.Length) + $body)) }
function SigningCertV2([System.Security.Cryptography.X509Certificates.X509Certificate2]$cert) {
  $sha = [System.Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)
  $serial = $cert.GetSerialNumber(); [Array]::Reverse($serial)           # GetSerialNumber is little-endian
  if ($serial[0] -band 0x80) { $serial = [byte[]](@(0) + $serial) }
  $issuer = $cert.IssuerName.RawData
  $generalNames = Der 0x30 (Der 0xA4 $issuer)                            # GeneralNames { directoryName [4] Name }
  $issuerSerial = Der 0x30 ([byte[]]($generalNames + (Der 0x02 $serial)))
  $essCertIdV2 = Der 0x30 ([byte[]]((Der 0x04 $sha) + $issuerSerial))     # hashAlgorithm omitted = SHA-256 (DER default)
  return Der 0x30 (Der 0x30 $essCertIdV2)                                 # SigningCertificateV2 { certs SEQUENCE OF ESSCertIDv2 }
}

function Sign([string]$data, $cert) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($data)
  # ETA Digital Signature Format v1.1: eContentType must be DigestData (1.2.840.113549.1.7.5)
  $ci = New-Object System.Security.Cryptography.Pkcs.ContentInfo ((New-Object System.Security.Cryptography.Oid "1.2.840.113549.1.7.5"), $bytes)
  $cms = New-Object System.Security.Cryptography.Pkcs.SignedCms ($ci, $true)   # detached
  $signer = New-Object System.Security.Cryptography.Pkcs.CmsSigner ($cert)
  $signer.DigestAlgorithm = New-Object System.Security.Cryptography.Oid "2.16.840.1.101.3.4.2.1"
  $signer.IncludeOption = [System.Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
  [void]$signer.SignedAttributes.Add((New-Object System.Security.Cryptography.Pkcs.Pkcs9SigningTime))
  [void]$signer.SignedAttributes.Add((New-Object System.Security.Cryptography.AsnEncodedData ("1.2.840.113549.1.9.16.2.47", (SigningCertV2 $cert))))
  $cms.ComputeSignature($signer, $false)
  return [Convert]::ToBase64String($cms.Encode())
}

$cert = Get-SigningCert
Write-Host ""
Write-Host "ClinicOS e-invoice signer is running" -ForegroundColor Green
Write-Host ("Certificate: {0}" -f $cert.Subject)
Write-Host ("Listening on http://localhost:{0}/  - keep this window open. Press Ctrl+C to stop." -f $Port)

$l = New-Object System.Net.HttpListener
$l.Prefixes.Add("http://localhost:$Port/")
$l.Start()
while ($l.IsListening) {
  $ctx = $l.GetContext(); $req = $ctx.Request; $res = $ctx.Response
  $origin = $req.Headers["Origin"]
  if ($Allowed -contains $origin) {
    $res.AddHeader("Access-Control-Allow-Origin", $origin)
    $res.AddHeader("Access-Control-Allow-Headers", "content-type")
    $res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    $res.AddHeader("Access-Control-Allow-Private-Network", "true")
  }
  $status = 200; $body = ""
  try {
    if ($req.HttpMethod -eq "OPTIONS") { $body = "" }
    elseif (-not ($Allowed -contains $origin)) { $status = 403; $body = '{"error":"origin not allowed"}' }
    elseif ($req.HttpMethod -eq "GET") { $body = (@{ ok = $true; certificate = $cert.Subject; until = $cert.NotAfter.ToString("yyyy-MM-dd") } | ConvertTo-Json -Compress) }
    elseif ($req.HttpMethod -eq "POST") {
      $sr = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8); $in = $sr.ReadToEnd() | ConvertFrom-Json
      if (-not $in.data -or $in.data.Length -gt 2000000) { throw "nothing to sign" }
      Write-Host ("{0:HH:mm:ss}  signing invoice {1}" -f (Get-Date), $in.label)
      $body = (@{ signature = (Sign $in.data $cert) } | ConvertTo-Json -Compress)
    }
  } catch { $status = 500; $body = (@{ error = $_.Exception.Message } | ConvertTo-Json -Compress); Write-Host $_.Exception.Message -ForegroundColor Red }
  $buf = [System.Text.Encoding]::UTF8.GetBytes($body)
  $res.StatusCode = $status; $res.ContentType = "application/json"; $res.ContentLength64 = $buf.Length
  $res.OutputStream.Write($buf, 0, $buf.Length); $res.Close()
}
