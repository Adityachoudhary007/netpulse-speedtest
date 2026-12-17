param(
    [int]$Port = 8080,
    [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path

$csharp = @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading;

public class NetPulseServer
{
    private readonly HttpListener _listener = new HttpListener();
    private readonly string _rootDir;
    private readonly byte[] _localChunk;
    private readonly ConcurrentDictionary<string, string> _profileNames = new ConcurrentDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    private volatile bool _running;

    private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" },
        { ".css",  "text/css; charset=utf-8" },
        { ".js",   "application/javascript; charset=utf-8" },
        { ".json", "application/json; charset=utf-8" },
        { ".svg",  "image/svg+xml" },
        { ".png",  "image/png" },
        { ".ico",  "image/x-icon" }
    };

    public NetPulseServer(string rootDir, int port)
    {
        _rootDir = Path.GetFullPath(rootDir);
        _listener.Prefixes.Add("http://localhost:" + port + "/");

        _localChunk = new byte[65536];
        var rng = new Random(42);
        rng.NextBytes(_localChunk);

        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072;
        ServicePointManager.DefaultConnectionLimit = 64;
        ServicePointManager.Expect100Continue = false;
    }

    public void SetProfileName(string interfaceAlias, string profileName)
    {
        if (!string.IsNullOrEmpty(interfaceAlias) && !string.IsNullOrEmpty(profileName))
        {
            _profileNames[interfaceAlias] = profileName;
        }
    }

    public void ClearProfileNames()
    {
        _profileNames.Clear();
    }

    public void Start()
    {
        _listener.Start();
        _running = true;
        ThreadPool.QueueUserWorkItem(_ => AcceptLoop());
    }

    public void Stop()
    {
        _running = false;
        try { _listener.Stop(); } catch { }
        try { _listener.Close(); } catch { }
    }

    private void AcceptLoop()
    {
        while (_running && _listener.IsListening)
        {
            try
            {
                var ctx = _listener.GetContext();
                ThreadPool.QueueUserWorkItem(_ => HandleContext(ctx));
            }
            catch (HttpListenerException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch
            {
                // Continue accepting requests
            }
        }
    }

    private void HandleContext(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        res.Headers["Cache-Control"] = "no-store, no-cache, must-revalidate";

        try
        {
            string path = (req.Url != null ? req.Url.AbsolutePath : "/") ?? "/";

            if (path == "/api/health")
            {
                bool internetOk = CheckTcpPort("speed.cloudflare.com", 443, 1200);
                WriteJson(res, 200, "{\"ok\":true,\"version\":\"1.0.0\",\"internetReachable\":" + (internetOk ? "true" : "false") + "}");
                return;
            }

            if (path == "/api/network/connection")
            {
                HandleNetworkConnection(req, res);
                return;
            }

            if (path == "/api/internet/meta")
            {
                HandleInternetMeta(res);
                return;
            }

            if (path == "/api/internet/ping")
            {
                HandleInternetPing(res);
                return;
            }

            if (path == "/api/internet/download")
            {
                HandleInternetDownload(req, res);
                return;
            }

            if (path == "/api/internet/upload")
            {
                HandleInternetUpload(req, res);
                return;
            }

            if (path == "/api/local/ping")
            {
                WriteText(res, 200, "text/plain; charset=utf-8", "pong");
                return;
            }

            if (path == "/api/local/download")
            {
                HandleLocalDownload(req, res);
                return;
            }

            if (path == "/api/local/upload")
            {
                HandleLocalUpload(req, res);
                return;
            }

            ServeStatic(path, res);
        }
        catch (Exception ex)
        {
            try
            {
                WriteJson(res, 502, "{\"error\":\"" + EscapeJson(ex.Message) + "\"}");
            }
            catch { }
        }
        finally
        {
            try { res.Close(); } catch { }
        }
    }

    private void HandleNetworkConnection(HttpListenerRequest req, HttpListenerResponse res)
    {
        string connectionType = "unknown";
        string adapterName = "";
        string adapterDesc = "";
        string wifiName = "";
        string deviceIp = "";

        try
        {
            NetworkInterface best = null;
            int bestScore = -1;

            foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                    ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;

                var ipProps = ni.GetIPProperties();
                bool hasGateway = ipProps != null && ipProps.GatewayAddresses != null && ipProps.GatewayAddresses.Count > 0;
                if (!hasGateway) continue;

                string descLower = (ni.Description ?? "").ToLowerInvariant();
                string nameLower = (ni.Name ?? "").ToLowerInvariant();
                bool isVirtual = descLower.Contains("virtual") || descLower.Contains("hyper-v") ||
                                 descLower.Contains("vmware") || descLower.Contains("vbox") ||
                                 descLower.Contains("tap-") || descLower.Contains("wintun") ||
                                 descLower.Contains("wireguard") || descLower.Contains("nordlynx") ||
                                 descLower.Contains("warp") || descLower.Contains("zerotier") ||
                                 descLower.Contains("tailscale") || descLower.Contains("vpn") ||
                                 nameLower.Contains("vethernet");

                int score = isVirtual ? 1 : 10;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211) score += 3;
                if (score > bestScore)
                {
                    bestScore = score;
                    best = ni;
                }
            }

            if (best != null)
            {
                adapterName = best.Name ?? "";
                adapterDesc = best.Description ?? "";
                string combined = (adapterName + " " + adapterDesc).ToLowerInvariant();

                if (best.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ||
                    combined.Contains("wi-fi") || combined.Contains("wifi") || combined.Contains("wireless"))
                {
                    connectionType = "wifi";
                }
                else if (best.NetworkInterfaceType == NetworkInterfaceType.Ppp ||
                         (int)best.NetworkInterfaceType == 243 ||
                         (int)best.NetworkInterfaceType == 244 ||
                         combined.Contains("cellular") || combined.Contains("wwan") ||
                         combined.Contains("mobile") || combined.Contains("lte") ||
                         combined.Contains("5g") || combined.Contains("rndis") ||
                         combined.Contains("android") || combined.Contains("apple mobile"))
                {
                    connectionType = "mobile";
                }
                else if (best.NetworkInterfaceType == NetworkInterfaceType.Ethernet ||
                         best.NetworkInterfaceType == NetworkInterfaceType.GigabitEthernet ||
                         best.NetworkInterfaceType == NetworkInterfaceType.FastEthernetT)
                {
                    connectionType = "ethernet";
                }

                var props = best.GetIPProperties();
                if (props != null && props.UnicastAddresses != null)
                {
                    string fallbackIpv6 = "";
                    foreach (var ua in props.UnicastAddresses)
                    {
                        if (ua.Address == null || IPAddress.IsLoopback(ua.Address)) continue;
                        if (ua.Address.AddressFamily == AddressFamily.InterNetwork)
                        {
                            string s = ua.Address.ToString();
                            if (!s.StartsWith("169.254."))
                            {
                                deviceIp = s;
                                break;
                            }
                        }
                        else if (ua.Address.AddressFamily == AddressFamily.InterNetworkV6 &&
                                 !ua.Address.IsIPv6LinkLocal && string.IsNullOrEmpty(fallbackIpv6))
                        {
                            fallbackIpv6 = ua.Address.ToString();
                        }
                    }
                    if (string.IsNullOrEmpty(deviceIp)) deviceIp = fallbackIpv6;
                }
            }

            if (req.RemoteEndPoint != null && req.RemoteEndPoint.Address != null &&
                !IPAddress.IsLoopback(req.RemoteEndPoint.Address))
            {
                deviceIp = req.RemoteEndPoint.Address.ToString();
            }

            if (connectionType == "wifi")
            {
                string prof;
                if (!string.IsNullOrEmpty(adapterName) && _profileNames.TryGetValue(adapterName, out prof))
                {
                    wifiName = prof;
                }
                else
                {
                    foreach (var kvp in _profileNames)
                    {
                        if (!string.IsNullOrEmpty(kvp.Value))
                        {
                            wifiName = kvp.Value;
                            break;
                        }
                    }
                }
            }
        }
        catch
        {
            // Return best effort metadata
        }

        string json = "{" +
            "\"connectionType\":\"" + EscapeJson(connectionType) + "\"," +
            "\"wifiName\":\"" + EscapeJson(wifiName) + "\"," +
            "\"signal\":\"\"," +
            "\"deviceIp\":\"" + EscapeJson(deviceIp) + "\"," +
            "\"adapterName\":\"" + EscapeJson(adapterName) + "\"," +
            "\"adapterDesc\":\"" + EscapeJson(adapterDesc) + "\"" +
        "}";
        WriteJson(res, 200, json);
    }

    private static HttpWebRequest CreateUpstreamRequest(string url, string method, int timeoutMs)
    {
        var upstream = (HttpWebRequest)WebRequest.Create(url);
        upstream.Method = method;
        upstream.Timeout = timeoutMs;
        upstream.ReadWriteTimeout = timeoutMs;
        upstream.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
        upstream.Headers["Origin"] = "https://speed.cloudflare.com";
        upstream.Referer = "https://speed.cloudflare.com/";
        return upstream;
    }

    private void HandleInternetMeta(HttpListenerResponse res)
    {
        var upstream = CreateUpstreamRequest("https://speed.cloudflare.com/meta", "GET", 5000);
        using (var upRes = (HttpWebResponse)upstream.GetResponse())
        using (var stream = upRes.GetResponseStream())
        using (var reader = new StreamReader(stream, Encoding.UTF8))
        {
            string json = reader.ReadToEnd();
            WriteJson(res, 200, json);
        }
    }

    private void HandleInternetPing(HttpListenerResponse res)
    {
        var sw = Stopwatch.StartNew();
        var upstream = CreateUpstreamRequest("https://speed.cloudflare.com/__down?bytes=0&t=" + Guid.NewGuid().ToString("N"), "GET", 5000);
        upstream.KeepAlive = true;

        using (var upRes = (HttpWebResponse)upstream.GetResponse())
        using (var stream = upRes.GetResponseStream())
        {
            byte[] buf = new byte[256];
            while (stream.Read(buf, 0, buf.Length) > 0) { }
        }
        sw.Stop();
        double ms = sw.Elapsed.TotalMilliseconds;
        WriteJson(res, 200, "{\"rttMs\":" + ms.ToString("F2", System.Globalization.CultureInfo.InvariantCulture) + ",\"target\":\"speed.cloudflare.com\"}");
    }

    private void HandleInternetDownload(HttpListenerRequest req, HttpListenerResponse res)
    {
        long bytes = ParseBytesParam(req, 25 * 1024 * 1024, 100 * 1024 * 1024);
        var upstream = CreateUpstreamRequest("https://speed.cloudflare.com/__down?bytes=" + bytes, "GET", 30000);

        using (var upRes = (HttpWebResponse)upstream.GetResponse())
        using (var upStream = upRes.GetResponseStream())
        {
            res.StatusCode = 200;
            res.ContentType = "application/octet-stream";
            if (upRes.ContentLength > 0)
            {
                res.ContentLength64 = upRes.ContentLength;
            }
            else
            {
                res.SendChunked = true;
            }

            byte[] buf = new byte[65536];
            int read;
            while ((read = upStream.Read(buf, 0, buf.Length)) > 0)
            {
                try
                {
                    res.OutputStream.Write(buf, 0, read);
                    res.OutputStream.Flush();
                }
                catch (HttpListenerException)
                {
                    // Client aborted download stream at end of measurement window
                    break;
                }
            }
        }
    }

    private void HandleInternetUpload(HttpListenerRequest req, HttpListenerResponse res)
    {
        var upstream = CreateUpstreamRequest("https://speed.cloudflare.com/__up", "POST", 30000);
        upstream.ContentType = "application/octet-stream";
        upstream.AllowWriteStreamBuffering = false;

        if (req.ContentLength64 > 0)
        {
            upstream.ContentLength = req.ContentLength64;
        }
        else
        {
            upstream.SendChunked = true;
        }

        long totalBytes = 0;
        var sw = Stopwatch.StartNew();

        using (var upReqStream = upstream.GetRequestStream())
        {
            byte[] buf = new byte[65536];
            int read;
            while ((read = req.InputStream.Read(buf, 0, buf.Length)) > 0)
            {
                upReqStream.Write(buf, 0, read);
                upReqStream.Flush();
                totalBytes += read;
            }
        }

        using (var upRes = (HttpWebResponse)upstream.GetResponse())
        using (var s = upRes.GetResponseStream())
        {
            if (s != null)
            {
                byte[] drain = new byte[1024];
                while (s.Read(drain, 0, drain.Length) > 0) { }
            }
        }
        sw.Stop();

        WriteJson(res, 200, "{\"uploadedBytes\":" + totalBytes + ",\"elapsedMs\":" + sw.Elapsed.TotalMilliseconds.ToString("F2", System.Globalization.CultureInfo.InvariantCulture) + "}");
    }

    private void HandleLocalDownload(HttpListenerRequest req, HttpListenerResponse res)
    {
        long bytes = ParseBytesParam(req, 32 * 1024 * 1024, 128 * 1024 * 1024);
        res.StatusCode = 200;
        res.ContentType = "application/octet-stream";
        res.ContentLength64 = bytes;

        long remaining = bytes;
        while (remaining > 0)
        {
            int toWrite = (int)Math.Min(_localChunk.Length, remaining);
            res.OutputStream.Write(_localChunk, 0, toWrite);
            remaining -= toWrite;
        }
        res.OutputStream.Flush();
    }

    private void HandleLocalUpload(HttpListenerRequest req, HttpListenerResponse res)
    {
        long total = 0;
        byte[] buf = new byte[65536];
        int read;
        while ((read = req.InputStream.Read(buf, 0, buf.Length)) > 0)
        {
            total += read;
        }
        WriteJson(res, 200, "{\"receivedBytes\":" + total + "}");
    }

    private void ServeStatic(string rawPath, HttpListenerResponse res)
    {
        string rel = rawPath == "/" ? "index.html" : rawPath.TrimStart('/');
        rel = rel.Replace('/', Path.DirectorySeparatorChar);
        string fullPath = Path.GetFullPath(Path.Combine(_rootDir, rel));

        if (!fullPath.StartsWith(_rootDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
        {
            WriteText(res, 404, "text/plain; charset=utf-8", "Not Found");
            return;
        }

        string ext = Path.GetExtension(fullPath);
        string mime = MimeTypes.ContainsKey(ext) ? MimeTypes[ext] : "application/octet-stream";
        byte[] data = File.ReadAllBytes(fullPath);
        res.StatusCode = 200;
        res.ContentType = mime;
        res.ContentLength64 = data.Length;
        res.OutputStream.Write(data, 0, data.Length);
    }

    private static bool CheckTcpPort(string host, int port, int timeoutMs)
    {
        try
        {
            using (var client = new TcpClient())
            {
                var ar = client.BeginConnect(host, port, null, null);
                bool success = ar.AsyncWaitHandle.WaitOne(timeoutMs);
                if (!success) return false;
                client.EndConnect(ar);
                return true;
            }
        }
        catch
        {
            return false;
        }
    }

    private static long ParseBytesParam(HttpListenerRequest req, long defaultVal, long maxVal)
    {
        string raw = req.QueryString["bytes"];
        long val;
        if (!long.TryParse(raw, out val) || val < 0) return defaultVal;
        return Math.Min(val, maxVal);
    }

    private static void WriteJson(HttpListenerResponse res, int code, string json)
    {
        WriteText(res, code, "application/json; charset=utf-8", json);
    }

    private static void WriteText(HttpListenerResponse res, int code, string contentType, string text)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(text);
        res.StatusCode = code;
        res.ContentType = contentType;
        res.ContentLength64 = bytes.Length;
        res.OutputStream.Write(bytes, 0, bytes.Length);
    }

    private static string EscapeJson(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ");
    }
}
'@

if (-not ([System.Management.Automation.PSTypeName]'NetPulseServer').Type) {
    Add-Type -TypeDefinition $csharp -Language CSharp
}

$server = $null
$boundPort = $Port
for ($p = $Port; $p -lt ($Port + 10); $p++) {
    try {
        $candidate = New-Object NetPulseServer($RootDir, $p)
        $candidate.Start()
        $server = $candidate
        $boundPort = $p
        break
    } catch {
        # Port busy, try next
    }
}

if (-not $server) {
    Write-Error "Unable to bind NetPulse server on ports $Port..$($Port + 9)."
    exit 1
}

$url = "http://localhost:$boundPort/"
Write-Host ""
Write-Host "  NetPulse Speed Test Server running at $url" -ForegroundColor Cyan
Write-Host "  Press Ctrl+C to stop." -ForegroundColor DarkGray
Write-Host ""

if ($OpenBrowser) {
    Start-Process $url
}

try {
    $tick = 0
    while ($true) {
        if ($tick % 10 -eq 0) {
            try {
                $server.ClearProfileNames()
                Get-NetConnectionProfile -ErrorAction SilentlyContinue | ForEach-Object {
                    $server.SetProfileName($_.InterfaceAlias, $_.Name)
                }
            } catch { }
        }
        $tick++
        Start-Sleep -Milliseconds 500
    }
} finally {
    $server.Stop()
}
