using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace Pyre
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            // "--smoke-test <file>" is used by the automated build: load the interface, report, exit.
            var smokeIndex = Array.IndexOf(args, "--smoke-test");
            var smokeFile = smokeIndex >= 0 && smokeIndex + 1 < args.Length ? args[smokeIndex + 1] : null;

            bool first;
            Mutex mutex;
            try
            {
                mutex = new Mutex(true, smokeFile == null ? "Pyre.SingleInstance.6f1c2c1e" : "Pyre.SmokeTest." + Guid.NewGuid(), out first);
            }
            catch (UnauthorizedAccessException)
            {
                // Another Windows account on this PC is already running Pyre; carry on as a separate copy.
                mutex = new Mutex(false);
                first = true;
            }
            using (mutex)
            {
                if (!first)
                {
                    // Pyre is already running: bring that window forward instead of opening a second one.
                    Native.PostMessage(Native.HWND_BROADCAST, Native.WM_SHOWPYRE, IntPtr.Zero, IntPtr.Zero);
                    return;
                }
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += (s, e) => Log(e.Exception);
                AppDomain.CurrentDomain.UnhandledException += (s, e) => Log(e.ExceptionObject as Exception);
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm(args.Contains("--minimized"), smokeFile));
                GC.KeepAlive(mutex);
            }
        }

        internal static string LogPath
        {
            get { return Path.Combine(HostConfig.Dir, "host.log"); }
        }

        internal static void Log(Exception ex)
        {
            if (ex != null) Log(ex.ToString());
        }

        internal static void Log(string text)
        {
            try
            {
                Directory.CreateDirectory(HostConfig.Dir);
                // Keep the log from growing without limit.
                var info = new FileInfo(LogPath);
                if (info.Exists && info.Length > 512 * 1024) info.Delete();
                File.AppendAllText(LogPath, DateTime.Now + " " + text + Environment.NewLine);
            }
            catch
            {
                // Nothing sensible left to do if logging itself fails.
            }
        }
    }
}
