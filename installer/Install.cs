using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Reflection;
using System.Diagnostics;
using System.IO.Compression;
using System.Text.RegularExpressions;

internal class Installed
{
    internal string Root, Password, Admin, Warning = "";
    internal int Port;
    internal void Run(bool verify)
    {
        var info = new ProcessStartInfo(Path.Combine(Root, "Photostudio.exe"), verify ? "--verify" : "") {
            WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true
        };
        using (var child = Process.Start(info)) if (verify)
        {
            if (!child.WaitForExit(55000)) { child.Kill(); throw new IOException("Истекло время проверки запуска."); }
            if (child.ExitCode != 0) throw new IOException("Не удалось запустить установленную копию.");
        }
    }
}

internal static class Install
{
    internal static string Suggest(string parent)
    {
        for (int n=1; ; n++)
        {
            var root = Path.Combine(parent, n == 1 ? "Photostudio" : "Photostudio-" + n);
            if (!Directory.Exists(root) && !File.Exists(root)) return root;
        }
    }

    internal static string Validate(string input)
    {
        input = input.Trim().TrimEnd('\\');
        if (!Regex.IsMatch(input, @"^[A-Za-z]:\\") || input.IndexOf(':', 2) != -1 ||
            input.IndexOf('/') >= 0 || !String.Equals(Path.GetFullPath(input), input, StringComparison.OrdinalIgnoreCase))
            throw new IOException("Укажите полный путь к новой папке на локальном диске.");
        string root = Path.GetFullPath(input);
        if (root.Length > 130) throw new IOException("Выберите более короткий путь, до 130 символов.");
        var drive = new DriveInfo(Path.GetPathRoot(root));
        if (drive.Name.StartsWith("C:", StringComparison.OrdinalIgnoreCase))
            throw new IOException("Выберите диск D или другой диск для данных. Диск C исключён.");
        if (drive.DriveType != DriveType.Fixed || !drive.IsReady || drive.DriveFormat != "NTFS")
            throw new IOException("Нужен локальный диск NTFS с поддержкой защиты папок.");
        if (drive.AvailableFreeSpace < 300L * 1024 * 1024)
            throw new IOException("Освободите хотя бы 300 МБ для программы и базы.");
        if (Directory.Exists(root) || File.Exists(root))
            throw new IOException("Папка уже существует. Выберите новое имя, чтобы сохранить прежние данные.");
        for (var dir = Directory.GetParent(root); dir != null; dir = dir.Parent)
        {
            if (!dir.Exists) throw new IOException("Сначала выберите существующую родительскую папку.");
            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Выберите папку без символических ссылок и перенаправлений.");
        }
        return root;
    }

    static void Extract(string stage)
    {
        var acl = new DirectorySecurity();
        acl.SetAccessRuleProtection(true, false);
        foreach (var sid in new [] { WindowsIdentity.GetCurrent().User,
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null) })
        {
            acl.AddAccessRule(new FileSystemAccessRule(sid, FileSystemRights.FullControl,
                InheritanceFlags.ObjectInherit | InheritanceFlags.ContainerInherit,
                PropagationFlags.None, AccessControlType.Allow));
        }
        Directory.CreateDirectory(stage, acl);
        if ((File.GetAttributes(stage) & FileAttributes.ReparsePoint) != 0) throw new IOException("Ошибка доступа к папке.");
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Studio.Payload"))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read))
        {
            foreach (var entry in zip.Entries)
            {
                if (entry.FullName.Contains(":")) throw new InvalidDataException("Неверное имя файла.");
                string file = Path.GetFullPath(Path.Combine(stage, entry.FullName));
                if (!file.StartsWith(stage + "\\", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Неверный путь в архиве.");
                if (entry.Name.Length == 0) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                entry.ExtractToFile(file, false);
            }
        }
    }

    static void Register(string root, string id)
    {
        // Current user's logon only. No elevated action, Run key, shortcuts,
        // service installation, inbound firewall rule or host-wide PATH change.
        var user = WindowsIdentity.GetCurrent().User.Value;
        dynamic scheduler = Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service", true));
        scheduler.Connect();
        dynamic task = scheduler.NewTask(0);
        task.RegistrationInfo.Description = "Локальная Фотостудия для " + root;
        task.Principal.UserId = user;
        task.Principal.LogonType = 3;
        task.Principal.RunLevel = 0;
        task.Settings.ExecutionTimeLimit = "PT0S";
        task.Settings.DisallowStartIfOnBatteries = false;
        task.Settings.StopIfGoingOnBatteries = false;
        task.Settings.MultipleInstances = 2;
        task.Settings.StartWhenAvailable = true;
        dynamic trigger = task.Triggers.Create(9);
        trigger.UserId = user;
        dynamic action = task.Actions.Create(0);
        action.Path = Path.Combine(root, "Photostudio.exe");
        action.WorkingDirectory = root;
        action.Arguments = "--startup";
        string name = "Photostudio-" + id;
        scheduler.GetFolder("\\").RegisterTaskDefinition(name, task, 2, user, null, 3);
    }

    internal static Installed Create(string folder, bool ai, bool startup, string email, Action<string> status, CancellationToken cancel)
    {
        string root = Validate(folder);
        string parent = Path.GetDirectoryName(root);
        string id = Guid.NewGuid().ToString("N");
        string stage = Path.Combine(parent, ".photostudio-" + id);
        var result = new Installed { Root = root, Port = Studio.FreePort(3000) };
        if (email != "" && (!Regex.IsMatch(email, @"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$") || email.Length > 180))
            throw new IOException("Проверьте адрес администратора или оставьте поле пустым.");
        if (Directory.Exists(stage)) throw new IOException("Не удалось подготовить папку установки.");
        bool moved = false;
        try
        {
            status("Распаковываю приложение и локальный сервер…");
            Extract(stage);
            cancel.ThrowIfCancellationRequested();
            int port = Studio.StandardModelPort;
            if (ai)
            {
                try { port = Ollama.Install(stage, status, cancel); }
                catch (Exception ex)
                {
                    cancel.ThrowIfCancellationRequested();
                    ai = false;
                    result.Warning = "Работает разбор по правилам. Ollama недоступна. " + ex.Message;
                }
            }
            cancel.ThrowIfCancellationRequested();
            string config = "NODE_ENV=production\nDEMO=0\nHOST=127.0.0.1\nPORT=" + result.Port +
                "\nAPP_ORIGIN=\nTRUST_PROXY=0\nDATA_DIR=./data\nBACKUP_DIR=./backups\nVAPID_SUBJECT=mailto:" +
                (email == "" ? "admin@example.org" : email) + "\nOLLAMA_MODEL=" + (ai ? Studio.Model : "") +
                "\nOLLAMA_PORT=" + port + "\n";
            File.WriteAllText(Path.Combine(stage, ".env"), config, Studio.Utf8);
            File.WriteAllText(Path.Combine(stage, ".studio-id"), id, Studio.Utf8);
            status("Проверяю вход директора, базу и резервную копию…");
            using (var child = Studio.Start(stage, false, 0, @"server\desktop.js --install"))
            {
                var response = child.StandardOutput.ReadToEndAsync();
                if (!child.WaitForExit(60000)) { child.Kill(); child.WaitForExit(); throw new IOException("Проверка заняла больше минуты."); }
                if (child.ExitCode != 0 || !response.Wait(3000)) throw new IOException("Не удалось создать или проверить локальную базу.");
                result.Password = Regex.Match(response.Result, @"Password: (\S+)").Groups[1].Value;
                result.Admin = Regex.Match(response.Result, @"Admin key: (\S+)").Groups[1].Value;
                if (result.Password.Length < 20 || result.Admin.Length < 32)
                    throw new IOException("Не удалось создать данные для входа.");
            }
            cancel.ThrowIfCancellationRequested();
            Validate(root);
            // A Windows virus scanner may hold the just-closed node.exe or
            // SQLite snapshot briefly. Never replace an existing destination.
            for (int attempt=0; ; attempt++)
            {
                cancel.ThrowIfCancellationRequested();
                try { Directory.Move(stage, root); break; }
                catch (IOException)
                {
                    if (attempt >= 28 || !Directory.Exists(stage) || Directory.Exists(root) || File.Exists(root)) throw;
                    Thread.Sleep(250);
                }
            }
            moved = true;
            if (startup)
            {
                status("Настраиваю запуск при входе в Windows…");
                try { Register(root, id); }
                catch { result.Warning += " Автозапуск недоступен. Запускайте Photostudio.exe вручную."; }
            }
            return result;
        }
        finally
        {
            // Only our private, still-uncommitted staging directory is eligible.
            if (!moved && Directory.Exists(stage) && Path.GetDirectoryName(stage) == parent &&
                Path.GetFileName(stage) == ".photostudio-" + id && (File.GetAttributes(stage) & FileAttributes.ReparsePoint) == 0)
            {
                try
                {
                    // The initial verified SQLite snapshot is read-only.
                    var backups = Path.Combine(stage, "backups", "live");
                    if (Directory.Exists(backups) && (File.GetAttributes(Path.GetDirectoryName(backups)) & FileAttributes.ReparsePoint) == 0 &&
                        (File.GetAttributes(backups) & FileAttributes.ReparsePoint) == 0)
                    {
                        foreach (var file in Directory.GetFiles(backups, "studio-*.sqlite"))
                            if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) == 0) File.SetAttributes(file, FileAttributes.Normal);
                    }
                    Directory.Delete(stage, true);
                }
                catch (IOException) {} catch (UnauthorizedAccessException) {}
            }
        }
    }
}
