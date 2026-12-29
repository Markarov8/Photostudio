using System;
using System.IO;
using System.Drawing;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Фотостудия")]

internal static class Launch
{
    [STAThread]
    static int Main(string[] args)
    {
        bool verify = args.Length == 1 && args[0] == "--verify";
        bool quiet = args.Length == 1 && args[0] == "--startup";
        string root = AppDomain.CurrentDomain.BaseDirectory;
        Process node = null, model = null;
        try
        {
            int port = Studio.Port(root, "PORT");
            string id = Guid.Parse(File.ReadAllText(Path.Combine(root, ".studio-id")).Trim()).ToString("N");
            bool owner;
            using (var mutex = new Mutex(true, @"Local\Photostudio-" + id, out owner))
            {
                if (!owner)
                {
                    if (verify) return 2;
                    if (!quiet) Studio.Open(port);
                    return 0;
                }
                if (File.Exists(Path.Combine(root, ".local-model")) && !verify)
                {
                    int aiPort = Studio.Port(root, "OLLAMA_PORT");
                    if (Studio.FreePort(aiPort) == aiPort)
                        model = Studio.Start(root, true, aiPort, "serve");
                }
                node = Studio.Start(root, false, 0, @"server\desktop.js");
                var first = node.StandardOutput.ReadLineAsync();
                if (!first.Wait(30000) || first.Result != "Photostudio listening on 127.0.0.1:" + port)
                    throw new IOException("Сервер не запустился. Проверьте порт " + port + " и наличие базы data\\live\\studio.sqlite.");
                if (!Studio.Get(port, "/api/intake", 5000).Contains("\"studioId\""))
                    throw new IOException("Сервер не прошёл проверку связи.");
                if (verify) return 0;
                Application.EnableVisualStyles();
                using (var icon = new NotifyIcon())
                using (var menu = new ContextMenuStrip())
                using (var watch = new System.Windows.Forms.Timer())
                {
                    Action open = delegate {
                        try { Studio.Open(port); }
                        catch { Studio.Error("Откройте " + Studio.Url(port) + " в браузере."); }
                    };
                    menu.Items.Add("Открыть в браузере", null, delegate { open(); });
                    menu.Items.Add("Скопировать адрес", null, delegate {
                        try { Clipboard.SetText(Studio.Url(port)); }
                        catch { Studio.Error(Studio.Url(port)); }
                    });
                    menu.Items.Add(new ToolStripSeparator());
                    menu.Items.Add("Остановить сервер", null, delegate { Application.ExitThread(); });
                    icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                    icon.Text = Studio.Name + "  ·  " + Studio.Url(port);
                    icon.ContextMenuStrip = menu;
                    icon.DoubleClick += delegate { open(); };
                    icon.Visible = true;
                    watch.Interval = 2000;
                    watch.Tick += delegate {
                        if (node.HasExited)
                        {
                            watch.Stop();
                            Studio.Error("Сервер остановился. Проверьте свободное место и запустите Фотостудию снова.");
                            Application.ExitThread();
                        }
                    };
                    watch.Start();
                    if (!quiet) open();
                    Application.Run();
                    icon.Visible = false;
                }
                GC.KeepAlive(mutex);
            }
            return 0;
        }
        catch (Exception ex)
        {
            if (!verify) Studio.Error(ex.Message);
            return 1;
        }
        finally
        {
            Studio.Stop(node);
            Studio.Stop(model);
        }
    }
}
