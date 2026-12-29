using System;
using System.IO;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Установка Фотостудии")]

internal class Setup : Form
{
    static readonly Color Ink = Color.FromArgb(29,35,48);
    static readonly Color Muted = Color.FromArgb(87,98,118);
    static readonly Color Accent = Color.FromArgb(217,67,26);
    readonly CancellationTokenSource cancel = new CancellationTokenSource();
    TextBox folder, email;
    Button primary, other, browse;
    Label progress, modelInfo;
    CheckBox auto, model;
    bool working, finished, wasInstalled;

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length == 2 && args[0] == "--verify")
        {
            // Smoke tests use normal provisioning but never register a task,
            // launch a browser, print credentials, or download a model.
            try
            {
                var app = Install.Create(args[1], false, false, "", delegate {}, CancellationToken.None);
                app.Run(true);
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.GetType().Name + " " + ex.HResult + " " + ex.Message + "\n" + ex.StackTrace);
                return 1;
            }
        }
        if (args.Length != 0) return 2;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Setup());
        return 0;
    }

    T Add<T>(T c, int x, int y, int width, int height) where T : Control
    {
        c.SetBounds(x, y, width, height);
        Controls.Add(c);
        return c;
    }

    Label Caption(string text, int y, int height, bool bold)
    {
        return Add(new Label { Text = text, AutoSize = false, ForeColor = bold ? Ink : Muted, UseMnemonic = false,
            Font = new Font("Segoe UI", 10, bold ? FontStyle.Bold : FontStyle.Regular) }, 32, y, 526, height);
    }

    Button ActionButton(string text, int x, int y, int width, bool strong)
    {
        var b = new Button { Text = text, Cursor = Cursors.Hand, FlatStyle = FlatStyle.Flat,
            BackColor = strong ? Accent : Color.FromArgb(240,242,247), ForeColor = strong ? Color.White : Ink,
            Font = new Font("Segoe UI", 10, FontStyle.Bold), UseVisualStyleBackColor = false };
        b.FlatAppearance.BorderSize = 0;
        return Add(b, x, y, width, 39);
    }

    void Header(string title)
    {
        Add(new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom }, 32, 28, 38, 38);
        Add(new Label { Text = title, Font = new Font("Segoe UI", 18, FontStyle.Bold), ForeColor = Ink }, 82, 25, 474, 43);
    }

    public Setup()
    {
        SuspendLayout();
        Font = new Font("Segoe UI", 10);
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(590, 532);
        BackColor = Color.White;
        ForeColor = Ink;
        Text = "Фотостудия   /   Установка";
        FormBorderStyle = FormBorderStyle.FixedSingle;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Header("Фотостудия");
        Caption("Локальный сервер, база и резервные копии в одной папке.", 78, 28, false);
        Caption("Новая папка установки", 117, 24, true);
        folder = Add(new TextBox { Text = Install.Suggest(@"D:\"), Font = new Font("Segoe UI", 11) }, 32, 149, 405, 33);
        browse = ActionButton("Выбрать", 448, 142, 110, false);
        browse.Click += delegate {
            using (var d = new FolderBrowserDialog { RootFolder = Environment.SpecialFolder.MyComputer,
                Description = "Где создать новую папку Фотостудии?", SelectedPath = @"D:\", ShowNewFolderButton = true })
            {
                if (d.ShowDialog(this) == DialogResult.OK) folder.Text = Install.Suggest(d.SelectedPath);
            }
        };
        Caption("Почта администратора для Web Push  ·  по желанию", 195, 25, true);
        email = Add(new TextBox { MaxLength = 180, Font = new Font("Segoe UI", 11) }, 32, 224, 526, 32);
        auto = Add(new CheckBox { Text = "Запускать при входе в Windows через Планировщик", Checked = true }, 32, 275, 526, 30);
        model = Add(new CheckBox { Text = "Разбирать заявки с помощью локальной Ollama" }, 32, 312, 526, 30);
        modelInfo = Caption("Проверяю наличие Qwen3 4B на компьютере…", 346, 50, false);
        progress = Caption("Новая база будет пустой. Приём заявок можно открыть в настройках.", 408, 48, false);
        other = ActionButton("Отмена", 286, 465, 113, false);
        primary = ActionButton("Установить", 410, 465, 148, true);
        AcceptButton = primary;
        CancelButton = other;
        other.Click += delegate { Close(); };
        primary.Click += Begin;
        model.Enabled = false;
        Shown += async delegate {
            bool exists = await Task.Run(() => Studio.HasModel(Studio.StandardModelPort));
            if (working || finished || IsDisposed) return;
            modelInfo.Text = exists ? "На компьютере уже есть Qwen3 4B. Повторная загрузка не нужна." :
                "Для модели потребуется скачать около 4,3 ГБ. Без неё заявки разбираются по встроенным правилам.";
            wasInstalled = exists;
            model.Checked = exists;
            model.Enabled = true;
        };
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if (working)
            {
                e.Cancel = true;
                cancel.Cancel();
                other.Enabled = false;
                progress.Text = "Завершаю текущую операцию…";
            }
        };
        ResumeLayout(true);
    }

    async void Begin(object sender, EventArgs e)
    {
        if (working) return;
        try
        {
            string target = folder.Text, address = email.Text.Trim();
            bool ai = model.Checked, startup = auto.Checked;
            if (ai && wasInstalled && !Studio.HasModel(Studio.StandardModelPort))
            {
                wasInstalled = false;
                model.Checked = false;
                modelInfo.Text = "Ollama больше не отвечает. Включите опцию повторно, чтобы скачать модель и сервер (около 4,3 ГБ).";
                return;
            }
            working = true;
            foreach (Control c in new Control[] { primary, browse, folder, email, model, auto }) c.Enabled = false;
            progress.ForeColor = Ink;
            Action<string> status = text => BeginInvoke(new Action(delegate { progress.Text = text; }));
            var app = await Task.Run(() => Install.Create(target, ai, startup, address, status, cancel.Token));
            working = false;
            finished = true;
            Complete(app);
        }
        catch (Exception ex)
        {
            working = false;
            if (cancel.IsCancellationRequested) { Close(); return; }
            foreach (Control c in new Control[] { primary, browse, folder, email, model, auto }) c.Enabled = true;
            progress.ForeColor = Accent;
            progress.Text = ex.Message;
        }
    }

    void Credential(string label, string value, int y)
    {
        Caption(label, y, 24, true);
        var field = Add(new TextBox { Text = value, BackColor = Color.White, ReadOnly = true,
            Font = new Font("Consolas", 10.5f), BorderStyle = BorderStyle.FixedSingle }, 32, y+28, 405, 30);
        var b = ActionButton("Копировать", 448, y+19, 110, false);
        b.Click += delegate {
            try { Clipboard.SetText(value); b.Text = "Готово"; }
            catch { field.Focus(); field.SelectAll(); }
        };
    }

    void Complete(Installed app)
    {
        SuspendLayout();
        Controls.Clear();
        Header("Сервер установлен");
        Caption("Сохраните оба секрета в менеджере паролей. Они показаны один раз.", 79, 45, false);
        Credential("Пароль директора    ·    логин director", app.Password, 132);
        Credential("Отдельный ключ технического меню /system", app.Admin, 211);
        Caption("Адрес на этом компьютере    " + Studio.Url(app.Port), 298, 26, true);
        Caption("Для повторного запуска используйте " + Path.Combine(app.Root, "Photostudio.exe"), 331, 60, false);
        string info = app.Warning.Length > 0 ? app.Warning : "Для остановки используйте значок Фотостудии рядом с часами.";
        Caption(info, 392, 64, false);
        other = ActionButton("Закрыть", 208, 465, 123, false);
        primary = ActionButton("Открыть Фотостудию", 341, 465, 217, true);
        other.Click += delegate { Close(); };
        primary.Click += delegate {
            try { app.Run(false); primary.Text = "Открыть ещё раз"; }
            catch (Exception error) { Studio.Error(error.Message); }
        };
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if (e.CloseReason == CloseReason.UserClosing &&
                MessageBox.Show("Пароль и ключ сохранены?", Studio.Name, MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) e.Cancel = true;
        };
        AcceptButton = primary;
        CancelButton = other;
        float scale = CurrentAutoScaleDimensions.Width / 96f;
        if (Math.Abs(scale - 1f) > 0.01f) foreach (Control c in Controls) c.Scale(new SizeF(scale, scale));
        ResumeLayout(true);
        primary.Focus();
    }
}
