using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Diagnostics;
using System.Threading;
using System.Net;
using System.Net.Sockets;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyProduct("Фотостудия")]
[assembly: System.Reflection.AssemblyVersion("1.1.0.0")]

internal static class Studio
{
    internal const string Name = "Фотостудия";
    internal const string Model = "qwen3:4b";
    internal const int StandardModelPort = 11434;
    internal static readonly Encoding Utf8 = new UTF8Encoding(false);

    internal static string Url(int port)
    {
        return "http://127.0.0.1:" + port;
    }

    internal static int Port(string root, string key)
    {
        foreach (var line in File.ReadAllLines(Path.Combine(root, ".env"), Utf8))
        {
            if (!line.StartsWith(key + "=", StringComparison.Ordinal)) continue;
            int port;
            if (Int32.TryParse(line.Substring(key.Length + 1), out port) && port > 1023 && port <= 65535) return port;
        }
        throw new InvalidDataException("Проверьте параметр " + key + " в файле .env.");
    }

    internal static int FreePort(int first)
    {
        for (int port = first; port < first + 200; port++)
        {
            var listener = new TcpListener(IPAddress.Loopback, port);
            try
            {
                listener.ExclusiveAddressUse = true;
                listener.Start();
                return port;
            }
            catch (SocketException) {}
            finally { listener.Stop(); }
        }
        throw new IOException("Нет свободного локального порта.");
    }

    internal static string Get(int port, string path, int timeout)
    {
        var request = (HttpWebRequest)WebRequest.Create(Url(port) + path);
        request.AllowAutoRedirect = false;
        request.Timeout = request.ReadWriteTimeout = timeout;
        request.Proxy = null;
        using (var response = (HttpWebResponse)request.GetResponse())
        using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
        {
            if (response.StatusCode != HttpStatusCode.OK) throw new IOException("Сервер не готов.");
            var buffer = new char[131072];
            int count = reader.ReadBlock(buffer, 0, buffer.Length);
            return new string(buffer, 0, count);
        }
    }

    internal static bool HasModel(int port)
    {
        try
        {
            return Regex.IsMatch(Get(port, "/api/tags", 1400), "\"(?:model|name)\"\\s*:\\s*\"qwen3:4b\"");
        }
        catch { return false; }
    }

    internal static Process Start(string root, bool model, int port, string arguments)
    {
        var profile = Path.Combine(root, "profile");
        var temp = Path.Combine(root, "tmp");
        Directory.CreateDirectory(profile);
        Directory.CreateDirectory(temp);
        var exe = Path.Combine(root, model ? @"ollama\ollama.exe" : @"runtime\node.exe");
        var info = new ProcessStartInfo(exe, arguments) {
            WorkingDirectory = root, CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        // Do not inherit credentials, Node preloads, paths or model settings
        // from the user's session or from another studio on the same PC.
        var env = info.EnvironmentVariables;
        env.Clear();
        foreach (string key in new [] { "SystemRoot","WINDIR","SystemDrive","ComSpec","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS" })
            env[key] = Environment.GetEnvironmentVariable(key) ?? "";
        env["PATH"] = Path.GetDirectoryName(exe) + ";" + Environment.SystemDirectory;
        env["TEMP"] = env["TMP"] = temp;
        env["HOME"] = env["USERPROFILE"] = env["APPDATA"] = env["LOCALAPPDATA"] = env["XDG_CACHE_HOME"] = profile;
        env["NO_PROXY"] = "127.0.0.1,localhost";
        if (model)
        {
            env["OLLAMA_HOST"] = "127.0.0.1:" + port;
            env["OLLAMA_MODELS"] = Path.Combine(root, "models");
            env["OLLAMA_NO_CLOUD"] = "1";
            env["OLLAMA_CONTEXT_LENGTH"] = "4096";
            env["OLLAMA_NUM_PARALLEL"] = "1";
            env["OLLAMA_MAX_LOADED_MODELS"] = "1";
            env["OLLAMA_KEEP_ALIVE"] = "30m";
        }
        var process = Process.Start(info);
        process.BeginErrorReadLine();
        if (model) process.BeginOutputReadLine();
        return process;
    }

    internal static void Stop(Process child)
    {
        if (child == null) return;
        try
        {
            if (!child.HasExited)
            {
                try { child.StandardInput.Close(); } catch (IOException) {}
                if (!child.WaitForExit(4500))
                {
                    child.Kill();
                    child.WaitForExit(4000);
                }
            }
        }
        catch (InvalidOperationException) {}
        finally { child.Dispose(); }
    }

    internal static void Open(int port)
    {
        Process.Start(new ProcessStartInfo(Url(port)) { UseShellExecute = true });
    }

    internal static void Error(string text)
    {
        MessageBox.Show(text, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}
