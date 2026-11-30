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
            using (var mutex = new Mutex(true, smokeFile == null ? "Pyre.SingleInstance.6f1c2c1e" : "Pyre.SmokeTest." + Guid.NewGuid(), out first))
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

        internal static void Log(Exception ex)
        {
            if (ex == null) return;
            try
            {
                Directory.CreateDirectory(HostConfig.Dir);
                File.AppendAllText(Path.Combine(HostConfig.Dir, "host.log"), DateTime.Now + " " + ex + Environment.NewLine);
            }
            catch
            {
                // Nothing sensible left to do if logging itself fails.
            }
        }
    }
}
