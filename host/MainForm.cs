using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Principal;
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
        private const string BrowserFlags =
            "--autoplay-policy=no-user-gesture-required" +
            " --unsafely-treat-insecure-origin-as-secure=http://" + UiHost +
            " --disable-features=BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,LocalNetworkAccessChecks";

        private readonly HostConfig cfg = HostConfig.Load();
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private readonly string appDir = AppDomain.CurrentDomain.BaseDirectory;
        private readonly NotifyIcon tray = new NotifyIcon();
        private readonly LocalServer server;
        private readonly bool startHidden;
        private readonly string smokeFile;
        private WebView2 web;         // null until WebView2 has started
        private string webFolder = ""; // the WebView2 data folder that worked
        private bool browserMode;     // WebView2 could not start: Pyre is open in the default browser instead
        private bool uiFromServer;    // the interface is loaded from the local server instead of the ui folder
        private bool uiReady;         // the interface has loaded and reported in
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
            Activated += (s, e) => { try { if (web != null) web.Focus(); } catch { } };
        }

        // ------------------------------------------------------------ start-up
        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            ApplyCaption("#0b0404");
            Program.Log("Pyre " + Application.ProductVersion + " starting from " + appDir + (IsElevated() ? " (administrator)" : "") +
                        " | settings in " + HostConfig.Dir + " | local data in " + AppPaths.Local + " | working folder " + Environment.CurrentDirectory);
            if (cfg.LocalServer) server.Start(cfg.Port, cfg.Lan);
            if (smokeFile != null)
            {
                var timeout = new Timer { Interval = 90000 };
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
                // The window engine is unavailable on this PC. Pyre still works: open it in the browser.
                if (await StartBrowserMode()) return;
                if (smokeFile != null)
                {
                    FinishSmokeTest("error: " + ex);
                    return;
                }
                MessageBox.Show(this,
                    "Pyre couldn't start its display engine (Microsoft Edge WebView2), and couldn't open in your browser either.\n\n" +
                    ex.Message + "\n\nA report was saved to:\n" + Program.LogPath,
                    "Pyre", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Quit();
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (startHidden) Hide(); // started with Windows: wait quietly in the tray
        }

        private static bool IsElevated()
        {
            try
            {
                using (var id = WindowsIdentity.GetCurrent())
                {
                    return new WindowsPrincipal(id).IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch { return false; }
        }

        /// <summary>
        /// Places WebView2 may keep its data (sign-in, settings, cache), best first. An administrator
        /// session gets its own folder because WebView2 refuses to share one across privilege levels.
        /// </summary>
        private static List<string> DataFolders()
        {
            var suffix = IsElevated() ? "-Admin" : "";
            var list = new List<string>();
            var forced = Environment.GetEnvironmentVariable("PYRE_TEST_WEBVIEW_FOLDER"); // used by the automated build
            if (!string.IsNullOrEmpty(forced)) list.Add(forced);
            list.Add(Path.Combine(AppPaths.Local, "Pyre", "WebView2" + suffix));
            list.Add(Path.Combine(HostConfig.Dir, "WebView2" + suffix));
            try { list.Add(Path.Combine(Path.GetTempPath(), "Pyre.WebView2" + suffix)); } catch { }
            return list;
        }

        private async Task InitWebView()
        {
            if (Environment.GetEnvironmentVariable("PYRE_TEST_NO_WEBVIEW") == "1") throw new InvalidOperationException("WebView2 disabled for testing");
            try { Program.Log("WebView2 runtime " + CoreWebView2Environment.GetAvailableBrowserVersionString()); }
            catch (Exception ex) { Program.Log("WebView2 runtime not found: " + ex.Message); }
            // These system-wide variables silently override the folder and engine an app asks for.
            foreach (var name in new[] { "WEBVIEW2_USER_DATA_FOLDER", "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE" })
            {
                var value = Environment.GetEnvironmentVariable(name);
                if (string.IsNullOrEmpty(value)) continue;
                Program.Log("Ignoring environment override " + name + "=" + value);
                Environment.SetEnvironmentVariable(name, null);
            }

            Exception last = null;
            var folders = DataFolders();
            for (var i = 0; i <= folders.Count; i++)
            {
                // Last resort: the final folder again, without Pyre's extra engine switches.
                var folder = folders[Math.Min(i, folders.Count - 1)];
                var flags = i < folders.Count ? BrowserFlags : null;
                var stage = "preparing the data folder";
                WebView2 view = null;
                try
                {
                    if (!Path.IsPathRooted(folder)) throw new IOException("Not a full path: " + folder);
                    Directory.CreateDirectory(folder);
                    var probe = Path.Combine(folder, "write-test-" + Guid.NewGuid().ToString("N") + ".tmp");
                    File.WriteAllText(probe, "ok");
                    File.Delete(probe);

                    stage = "creating the environment";
                    var env = await CoreWebView2Environment.CreateAsync(null, folder, new CoreWebView2EnvironmentOptions(flags));

                    stage = "creating the view";
                    view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
                    Controls.Add(view);
                    await view.EnsureCoreWebView2Async(env);

                    stage = "loading the interface";
                    web = view;
                    webFolder = folder;
                    Configure(view.CoreWebView2);
                    Program.Log("WebView2 started with data folder " + folder + (flags == null ? " (no extra switches)" : ""));
                    return;
                }
                catch (Exception ex)
                {
                    last = new InvalidOperationException(
                        "Failed while " + stage + " (0x" + ex.HResult.ToString("X8") + "): " + ex.Message + "\nData folder: " + folder, ex);
                    Program.Log("WebView2 attempt " + (i + 1) + " failed while " + stage + " in " + folder + ": " + ex);
                    web = null;
                    if (view != null)
                    {
                        try { Controls.Remove(view); view.Dispose(); } catch { }
                    }
                }
            }
            throw last ?? new InvalidOperationException("WebView2 could not start");
        }

        private void Configure(CoreWebView2 core)
        {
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
            // If the interface fails to load one way, try the next: http, then https, then the local server.
            core.NavigationCompleted += (s, e) =>
            {
                if (e.IsSuccess || uiReady || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                Program.Log("The interface failed to load from " + core.Source + " (" + e.WebErrorStatus + ")");
                if (uiFromServer) return;
                if (!triedHttps)
                {
                    triedHttps = true;
                    core.Navigate("https://" + UiHost + "/index.html");
                    return;
                }
                uiFromServer = true;
                LoadInterface(core);
            };
            core.WebMessageReceived += OnWebMessage;

            try
            {
                if (Environment.GetEnvironmentVariable("PYRE_TEST_NO_MAPPING") == "1") throw new InvalidOperationException("folder mapping disabled for testing");
                core.SetVirtualHostNameToFolderMapping(UiHost, Path.Combine(appDir, "ui"), CoreWebView2HostResourceAccessKind.Allow);
            }
            catch (Exception ex)
            {
                Program.Log("Could not map the interface folder (0x" + ex.HResult.ToString("X8") + " " + ex.Message + "); loading it from the local server instead");
                uiFromServer = true;
            }
            LoadInterface(core);
        }

        private async void LoadInterface(CoreWebView2 core)
        {
            try
            {
                if (!uiFromServer)
                {
                    core.Navigate("http://" + UiHost + "/index.html");
                    return;
                }
                if (!await WaitForServer())
                {
                    Program.Log("The local server did not answer, so the interface could not be loaded from it");
                    return;
                }
                core.Navigate(BrowserUrl);
            }
            catch (Exception ex)
            {
                Program.Log(ex);
            }
        }

        // ------------------------------------------------------------ browser fallback
        private string BrowserUrl
        {
            get { return "http://127.0.0.1:" + cfg.Port + "/"; }
        }

        /// <summary>
        /// When WebView2 cannot start, serve the same interface from the local server and open it in
        /// the default browser. Pyre keeps running in the tray so the server stays up.
        /// </summary>
        private async Task<bool> StartBrowserMode()
        {
            if (!await WaitForServer())
            {
                Program.Log("Browser fallback failed: the local server did not answer on port " + cfg.Port);
                return false;
            }
            Program.Log("WebView2 unavailable; running in the default browser at " + BrowserUrl);
            if (smokeFile != null)
            {
                FinishSmokeTest("browser-fallback url=" + BrowserUrl + " server=" + server.Running);
                return true;
            }
            browserMode = true;
            ShowInTaskbar = false;
            Hide();
            OpenExternal(BrowserUrl);
            if (!cfg.BrowserModeExplained)
            {
                cfg.BrowserModeExplained = true;
                cfg.Save();
                MessageBox.Show(
                    "Pyre couldn't open its own window on this PC, so it opened in your web browser instead. Everything works the same there.\n\n" +
                    "Pyre keeps running in the tray, next to the clock. Click the flame to open Pyre again, or right-click it to quit.\n\n" +
                    "A report on what went wrong was saved to:\n" + Program.LogPath,
                    "Pyre", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            return true;
        }

        /// <summary>Makes sure the local server is running and answering (it serves the interface too).</summary>
        private async Task<bool> WaitForServer()
        {
            if (!server.Installed) return false;
            if (!server.Running) server.Start(cfg.Port, cfg.Lan);
            for (var i = 0; i < 40; i++)
            {
                if (await Task.Run(() => ServerAnswers())) return true;
                await Task.Delay(250);
            }
            return false;
        }

        private bool ServerAnswers()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(BrowserUrl + "api/health");
                req.Timeout = 1500;
                req.Proxy = null;
                using (var res = (HttpWebResponse)req.GetResponse())
                {
                    return res.StatusCode == HttpStatusCode.OK;
                }
            }
            catch { return false; }
        }

        private bool IsOurs(string uri)
        {
            Uri u;
            if (!Uri.TryCreate(uri, UriKind.Absolute, out u)) return false;
            if (u.Scheme == "about" || u.Scheme == "blob" || u.Scheme == "data" || u.Scheme == "devtools") return true;
            if (uiFromServer && u.IsLoopback && u.Port == cfg.Port) return true;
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
                    uiReady = true;
                    SendState();
                    if (smokeFile != null)
                    {
                        object secure;
                        m.TryGetValue("secure", out secure);
                        FinishSmokeTest("ui-ready secure=" + secure + " href=" + Str(m, "href") + " server=" + server.Running +
                                        " admin=" + IsElevated() + " folder=" + webFolder);
                    }
                    break;
                case "theme": ApplyCaption(Str(m, "caption")); break;
                case "notify": Notify(Str(m, "title"), Str(m, "body")); break;
                case "openExternal": OpenExternal(Str(m, "url")); break;
                case "devtools": if (web != null) web.CoreWebView2.OpenDevToolsWindow(); break;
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
            Environment.Exit(result.StartsWith("ui-ready") || result.StartsWith("browser-fallback") ? 0 : 2);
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
            if (web == null || web.CoreWebView2 == null) return;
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
            if (browserMode)
            {
                OpenExternal(BrowserUrl);
                return;
            }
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
            if (!browserMode) SaveWindow();
            if (!quitting && !browserMode && cfg.CloseToTray && e.CloseReason == CloseReason.UserClosing)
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
