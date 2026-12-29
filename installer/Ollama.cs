using System;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

// Opt-in only. Bundling a CPU/GPU runtime and weights in every download
// would cost more than four gigabytes even for an existing local server.
internal static class Ollama
{
    const string Release = "https://github.com/ollama/ollama/releases/download/v0.40.26/ollama-windows-amd64.zip";
    const string Sha256 = "29af00634c3e9122d0c48bc4973b96b5a1fd62ce359b0a25043c36c522bfc891";
    const long Size = 1812044673;

    static void Download(string file, Action<string> status, CancellationToken cancel)
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        var request = (HttpWebRequest)WebRequest.Create(Release);
        request.UserAgent = "Photostudio Windows setup";
        request.Timeout = request.ReadWriteTimeout = 60000;
        using (cancel.Register(request.Abort))
        using (var response = (HttpWebResponse)request.GetResponse())
        using (var input = response.GetResponseStream())
        using (var output = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        using (var hash = SHA256.Create())
        {
            if (response.ResponseUri.Scheme != "https") throw new InvalidDataException("Проверьте HTTPS.");
            var buffer = new byte[128 * 1024];
            int length, last = -1;
            while ((length = input.Read(buffer, 0, buffer.Length)) != 0)
            {
                cancel.ThrowIfCancellationRequested();
                output.Write(buffer, 0, length);
                hash.TransformBlock(buffer, 0, length, null, 0);
                if (output.Length > Size) throw new InvalidDataException("Неверный размер архива Ollama.");
                int pct = (int)(100 * output.Length / Size);
                if (pct != last) status("Загрузка Ollama  ·  " + pct + "%");
                last = pct;
            }
            hash.TransformFinalBlock(new byte[0], 0, 0);
            if (output.Length != Size || BitConverter.ToString(hash.Hash).Replace("-", "").ToLowerInvariant() != Sha256)
                throw new InvalidDataException("Контрольная сумма Ollama не совпала.");
        }
    }

    static void Pull(int port, Action<string> status, CancellationToken cancel)
    {
        var request = (HttpWebRequest)WebRequest.Create(Studio.Url(port) + "/api/pull");
        request.Method = "POST";
        request.ContentType = "application/json";
        request.Timeout = request.ReadWriteTimeout = 120000;
        request.AllowAutoRedirect = false;
        request.Proxy = null;
        byte[] body = Encoding.UTF8.GetBytes("{\"model\":\"" + Studio.Model + "\",\"stream\":true}");
        request.ContentLength = body.Length;
        using (cancel.Register(request.Abort))
        {
            using (var output = request.GetRequestStream()) output.Write(body, 0, body.Length);
            using (var response = request.GetResponse())
            using (var input = new StreamReader(response.GetResponseStream()))
            {
                string line;
                int last = -1;
                while ((line = input.ReadLine()) != null)
                {
                    cancel.ThrowIfCancellationRequested();
                    if (Regex.IsMatch(line, "\"status\"\\s*:\\s*\"success\"")) return;
                    if (line.Contains("\"error\"")) break;
                    var size = Regex.Match(line, "\"total\"\\s*:\\s*([0-9]+)");
                    var done = Regex.Match(line, "\"completed\"\\s*:\\s*([0-9]+)");
                    if (!size.Success || !done.Success) continue;
                    long total = Int64.Parse(size.Groups[1].Value);
                    if (total < 100000000) continue;
                    int pct = (int)(100 * Int64.Parse(done.Groups[1].Value) / total);
                    if (pct != last) status("Загрузка Qwen3 4B  ·  " + pct + "%");
                    last = pct;
                }
            }
        }
        throw new IOException("Ollama не подтвердила загрузку модели.");
    }

    internal static int Install(string root, Action<string> status, CancellationToken cancel)
    {
        if (Studio.HasModel(Studio.StandardModelPort)) return Studio.StandardModelPort;
        var disk = new DriveInfo(Path.GetPathRoot(root));
        if (disk.AvailableFreeSpace < 10L * 1024 * 1024 * 1024) throw new IOException("Для Ollama требуется 10 ГБ свободного места.");
        string file = Path.Combine(root, "ollama-windows.zip");
        int port = Studio.FreePort(11435);
        Process server = null;
        try
        {
            Download(file, status, cancel);
            cancel.ThrowIfCancellationRequested();
            status("Проверяю и распаковываю Ollama…");
            ZipFile.ExtractToDirectory(file, Path.Combine(root, "ollama"));
            File.Delete(file);
            cancel.ThrowIfCancellationRequested();
            server = Studio.Start(root, true, port, "serve");
            bool ready = false;
            for (int i=0; i<60 && !server.HasExited; i++)
            {
                cancel.ThrowIfCancellationRequested();
                try { Studio.Get(port, "/api/version", 800); ready = !server.HasExited; break; }
                catch (WebException) { Thread.Sleep(500); }
            }
            if (!ready) throw new IOException("Локальная служба Ollama не запустилась.");
            status("Загружаю Qwen3 4B…");
            Pull(port, status, cancel);
            if (!Studio.HasModel(port)) throw new IOException("Модель не найдена в Ollama.");
            File.WriteAllText(Path.Combine(root, ".local-model"), Studio.Model, Studio.Utf8);
            return port;
        }
        finally
        {
            Studio.Stop(server);
            if (File.Exists(file)) File.Delete(file);
        }
    }
}
