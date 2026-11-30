using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace Pyre
{
    /// <summary>
    /// The Pyre window. The interface itself lives in the "ui" folder and is drawn by WebView2;
    /// this class supplies everything a web page cannot do on its own: the window, the tray icon,
    /// Windows notifications, starting the local server, and opening links in the real browser.
    /// </summary>
    internal sealed class MainForm : Form
    {
        // *.localhost is treated as a secure origin, so the microphone, camera and screen share work,
        // and because the page is plain http it may talk to a server on your network without TLS.
        private const string UiHost = "pyre.localhost";
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

        private readonly HostConfig cfg = HostConfig.Load();
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private readonly string appDir = AppDomain.CurrentDomain.BaseDirectory;
        private readonly WebView2 web = new WebView2();
        private readonly NotifyIcon tray = new NotifyIcon();
        private readonly LocalServer server;
        private readonly bool startHidden;
        private readonly string smokeFile;
        private bool quitting;
        private bool triedHttps;
        private DateTime lastBalloon = DateTime.MinValue;

        public MainForm(bool startHidden, string smokeFile)
        {
            this.startHidden = startHidden;
            this.smokeFile = smokeFile;
            server = new LocalServer(appDir);

            Text = "Pyre";
            BackColor = Color.FromArgb(11, 4, 4);
            MinimumSize = new Size(980, 620);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            StartPosition = FormStartPosition.Manual;
            RestoreWindow();

            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);

            var menu = new ContextMenuStrip();
            menu.Items.Add("Open Pyre", null, (s, e) => ShowWindow());
            menu.Items.Add("Quit Pyre", null, (s, e) => Quit());
            tray.Icon = Icon;
            tray.Text = "Pyre";
            tray.ContextMenuStrip = menu;
            tray.Visible = true;
            tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) ShowWindow(); };
            tray.BalloonTipClicked += (s, e) => ShowWindow();

            server.Changed += () =>
            {
                try { if (IsHandleCreated && !IsDisposed) BeginInvoke(new Action(SendState)); } catch { }
            };
            Activated += (s, e) => { try { web.Focus(); } catch { } };
        }

        // ------------------------------------------------------------ start-up
        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            ApplyCaption("#0b0404");
            if (cfg.LocalServer) server.Start(cfg.Port, cfg.Lan);
            if (smokeFile != null)
            {
                var timeout = new Timer { Interval = 60000 };
                timeout.Tick += (s, a) => FinishSmokeTest("timeout: the interface never reported ready");
                timeout.Start();
            }
            try
            {
                await InitWebView();
            }
            catch (Exception ex)
            {
                Program.Log(ex);
                if (smokeFile != null)
                {
                    FinishSmokeTest("error: " + ex);
                    return;
                }
                MessageBox.Show(this,
                    "Pyre couldn't start its display engine (Microsoft Edge WebView2).\n\n" + ex.Message +
                    "\n\nInstall the WebView2 Runtime from https://go.microsoft.com/fwlink/p/?LinkId=2124703 and start Pyre again.",
                    "Pyre", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Quit();
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (startHidden) Hide(); // started with Windows: wait quietly in the tray
        }

        private async Task InitWebView()
        {
            var userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Pyre", "WebView2");
            var options = new CoreWebView2EnvironmentOptions(
                "--autoplay-policy=no-user-gesture-required" +
                " --unsafely-treat-insecure-origin-as-secure=http://" + UiHost +
                " --disable-features=BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,LocalNetworkAccessChecks");
            var env = await CoreWebView2Environment.CreateAsync(null, userData, options);
            await web.EnsureCoreWebView2Async(env);

            var core = web.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping(UiHost, Path.Combine(appDir, "ui"), CoreWebView2HostResourceAccessKind.Allow);
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDevToolsEnabled = true;

            // Pyre's own pages may use the microphone, camera, screen capture, clipboard and notifications.
            core.PermissionRequested += (s, e) =>
            {
                if (IsOurs(e.Uri)) e.State = CoreWebView2PermissionState.Allow;
            };
            // Links never replace the app: they open in the default browser.
            core.NewWindowRequested += (s, e) =>
            {
                e.Handled = true;
                OpenExternal(e.Uri);
            };
            core.NavigationStarting += (s, e) =>
            {
                if (IsOurs(e.Uri)) return;
                e.Cancel = true;
                OpenExternal(e.Uri);
            };
            core.NavigationCompleted += (s, e) =>
            {
                if (e.IsSuccess || triedHttps) return;
                triedHttps = true;
                core.Navigate("https://" + UiHost + "/index.html");
            };
            core.WebMessageReceived += OnWebMessage;
            core.Navigate("http://" + UiHost + "/index.html");
        }

        private static bool IsOurs(string uri)
        {
            Uri u;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return false;
            if (u.Scheme == "about" || u.Scheme == "blob" || u.Scheme == "data" || u.Scheme == "devtools") return true;
            return string.Equals(u.Host, UiHost, StringComparison.OrdinalIgnoreCase);
        }

        private static void OpenExternal(string uri)
        {
            Uri u;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return;
            if (u.Scheme != Uri.UriSchemeHttp && u.Scheme != Uri.UriSchemeHttps && u.Scheme != Uri.UriSchemeMailto) return;
            try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch { }
        }

        // ------------------------------------------------------------ messages from the interface
        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            Dictionary<string, object> m;
            try { m = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson); }
            catch { return; }
            if (m == null) return;

            switch (Str(m, "type"))
            {
                case "ready":
                    SendState();
                    if (smokeFile != null)
                    {
                        object secure;
                        m.TryGetValue("secure", out secure);
                        FinishSmokeTest("ui-ready secure=" + secure + " href=" + Str(m, "href") + " server=" + server.Running);
                    }
                    break;
                case "theme": ApplyCaption(Str(m, "caption")); break;
                case "notify": Notify(Str(m, "title"), Str(m, "body")); break;
                case "openExternal": OpenExternal(Str(m, "url")); break;
                case "devtools": web.CoreWebView2.OpenDevToolsWindow(); break;
                case "set":
                    object value;
                    m.TryGetValue("value", out value);
                    ChangeSetting(Str(m, "key"), value is bool && (bool)value);
                    break;
            }
        }

        private void FinishSmokeTest(string result)
        {
            try { File.WriteAllText(smokeFile, result); } catch { }
            server.Dispose();
            tray.Visible = false;
            Environment.Exit(result.StartsWith("ui-ready") ? 0 : 2);
        }

        private static string Str(Dictionary<string, object> m, string key)
        {
            object v;
            return m.TryGetValue(key, out v) ? v as string ?? "" : "";
        }

        private void ChangeSetting(string key, bool on)
        {
            switch (key)
            {
                case "localServer":
                    cfg.LocalServer = on;
                    if (on) server.Start(cfg.Port, cfg.Lan); else server.Stop();
                    break;
                case "lan":
                    cfg.Lan = on;
                    if (cfg.LocalServer) server.Start(cfg.Port, cfg.Lan);
                    break;
                case "closeToTray":
                    cfg.CloseToTray = on;
                    break;
                case "autoStart":
                    SetAutoStart(on);
                    break;
            }
            cfg.Save();
            SendState();
        }

        private void SendState()
        {
            if (web.CoreWebView2 == null) return;
            var state = new Dictionary<string, object>
            {
                { "type", "state" },
                { "version", Application.ProductVersion },
                { "localServer", cfg.LocalServer },
                { "lan", cfg.Lan },
                { "port", cfg.Port },
                { "serverRunning", server.Running },
                { "serverInstalled", server.Installed },
                { "addresses", LanAddresses() },
                { "closeToTray", cfg.CloseToTray },
                { "autoStart", GetAutoStart() },
            };
            try { web.CoreWebView2.PostWebMessageAsJson(json.Serialize(state)); } catch { }
        }

        private static List<string> LanAddresses()
        {
            var list = new List<string>();
            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up || ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    foreach (var a in ni.GetIPProperties().UnicastAddresses)
                    {
                        if (a.Address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(a.Address)) continue;
                        var text = a.Address.ToString();
                        if (!text.StartsWith("169.254.") && !list.Contains(text)) list.Add(text);
                    }
                }
            }
            catch { }
            return list;
        }

        // ------------------------------------------------------------ window chrome, tray, notifications
        private void ApplyCaption(string hex)
        {
            if (string.IsNullOrEmpty(hex) || !IsHandleCreated) return;
            Color c;
            try { c = ColorTranslator.FromHtml(hex); } catch { return; }
            if (c.IsEmpty) return;
            try
            {
                int dark = (c.R * 299 + c.G * 587 + c.B * 114) / 1000 < 140 ? 1 : 0;
                Native.DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int)); // dark title bar text and buttons
                int colorRef = c.R | (c.G << 8) | (c.B << 16);
                Native.DwmSetWindowAttribute(Handle, 35, ref colorRef, sizeof(int)); // title bar colour (Windows 11)
            }
            catch { }
        }

        private void Notify(string title, string body)
        {
            if (Visible && WindowState != FormWindowState.Minimized && ContainsFocus) return;
            if (Visible) Native.Flash(Handle);
            if ((DateTime.Now - lastBalloon).TotalSeconds < 2) return;
            lastBalloon = DateTime.Now;
            try
            {
                tray.ShowBalloonTip(5000, Clip(title, 60, "Pyre"), Clip(body, 200, "New activity"), ToolTipIcon.None);
            }
            catch { }
        }

        private static string Clip(string text, int max, string fallback)
        {
            if (string.IsNullOrWhiteSpace(text)) return fallback;
            return text.Length <= max ? text : text.Substring(0, max - 1) + "…";
        }

        private void ShowWindow()
        {
            Show();
            if (WindowState == FormWindowState.Minimized) WindowState = cfg.Maximized ? FormWindowState.Maximized : FormWindowState.Normal;
            Activate();
            Native.SetForegroundWindow(Handle);
        }

        private void Quit()
        {
            quitting = true;
            Close();
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == (int)Native.WM_SHOWPYRE)
            {
                ShowWindow();
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            SaveWindow();
            if (!quitting && cfg.CloseToTray && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                if (!cfg.TrayTipShown)
                {
                    cfg.TrayTipShown = true;
                    try
                    {
                        tray.ShowBalloonTip(6000, "Pyre is still running",
                            "It stays in the tray so you don't miss messages or calls. Right-click the flame to quit.", ToolTipIcon.None);
                    }
                    catch { }
                }
                cfg.Save();
                return;
            }
            base.OnFormClosing(e);
            cfg.Save();
            server.Dispose();
            tray.Visible = false;
            tray.Dispose();
        }

        // ------------------------------------------------------------ remembered window position
        private void RestoreWindow()
        {
            var size = new Size(Math.Max(cfg.Width, MinimumSize.Width), Math.Max(cfg.Height, MinimumSize.Height));
            var wanted = new Rectangle(new Point(cfg.X, cfg.Y), size);
            var onScreen = cfg.X != -1 && Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(wanted));
            if (onScreen)
            {
                Bounds = wanted;
            }
            else
            {
                var area = Screen.PrimaryScreen.WorkingArea;
                var w = Math.Min(size.Width, area.Width);
                var h = Math.Min(size.Height, area.Height);
                Bounds = new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
            }
            if (cfg.Maximized) WindowState = FormWindowState.Maximized;
        }

        private void SaveWindow()
        {
            if (WindowState == FormWindowState.Minimized) return;
            cfg.Maximized = WindowState == FormWindowState.Maximized;
            if (WindowState == FormWindowState.Normal)
            {
                cfg.X = Bounds.X;
                cfg.Y = Bounds.Y;
                cfg.Width = Bounds.Width;
                cfg.Height = Bounds.Height;
            }
        }

        // ------------------------------------------------------------ start with Windows
        private static bool GetAutoStart()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey, false))
                {
                    return key != null && key.GetValue("Pyre") != null;
                }
            }
            catch { return false; }
        }

        private static void SetAutoStart(bool on)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKey, true))
                {
                    if (key == null) return;
                    if (on) key.SetValue("Pyre", "\"" + Application.ExecutablePath + "\" --minimized");
                    else key.DeleteValue("Pyre", false);
                }
            }
            catch { }
        }
    }
}
