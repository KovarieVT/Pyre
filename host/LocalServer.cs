using System;
using System.Diagnostics;
using System.IO;

namespace Pyre
{
    /// <summary>Runs the bundled Pyre server (server\node.exe) as a hidden child process.</summary>
    internal sealed class LocalServer : IDisposable
    {
        private readonly string appDir;
        private readonly object gate = new object();
        private Process proc;
        private IntPtr job = IntPtr.Zero;

        public event Action Changed;

        public LocalServer(string appDir)
        {
            this.appDir = appDir;
        }

        private string NodePath { get { return Path.Combine(appDir, "server", "node.exe"); } }
        private string ScriptPath { get { return Path.Combine(appDir, "server", "src", "index.js"); } }
        public static string LogPath { get { return Path.Combine(HostConfig.Dir, "server.log"); } }

        public bool Installed
        {
            get { return File.Exists(NodePath) && File.Exists(ScriptPath); }
        }

        public bool Running
        {
            get
            {
                try { return proc != null && !proc.HasExited; }
                catch { return false; }
            }
        }

        public void Start(int port, bool lan)
        {
            Stop();
            if (!Installed) return;
            try
            {
                var data = Path.Combine(HostConfig.Dir, "server");
                Directory.CreateDirectory(data);
                try { File.WriteAllText(LogPath, "Pyre local server, started " + DateTime.Now + Environment.NewLine); } catch { }

                var psi = new ProcessStartInfo
                {
                    FileName = NodePath,
                    Arguments = Quote(ScriptPath) + " --port " + port + " --host " + (lan ? "0.0.0.0" : "127.0.0.1") +
                                " --data " + Quote(data) + " --client " + Quote(Path.Combine(appDir, "ui")),
                    WorkingDirectory = Path.Combine(appDir, "server"),
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                };
                var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
                DataReceivedEventHandler write = (s, e) =>
                {
                    if (e.Data == null) return;
                    try { lock (gate) File.AppendAllText(LogPath, e.Data + Environment.NewLine); } catch { }
                };
                p.OutputDataReceived += write;
                p.ErrorDataReceived += write;
                p.Exited += (s, e) => RaiseChanged();
                p.Start();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                proc = p;
                try
                {
                    if (job == IntPtr.Zero) job = Native.CreateKillOnCloseJob();
                    if (job != IntPtr.Zero) Native.AssignProcessToJobObject(job, p.Handle);
                }
                catch { }
            }
            catch (Exception ex)
            {
                try { File.AppendAllText(LogPath, "Could not start the server: " + ex.Message + Environment.NewLine); } catch { }
                proc = null;
            }
            RaiseChanged();
        }

        public void Stop()
        {
            var p = proc;
            proc = null;
            if (p == null) return;
            try
            {
                if (!p.HasExited)
                {
                    p.Kill();
                    p.WaitForExit(3000);
                }
            }
            catch { }
            try { p.Dispose(); } catch { }
            RaiseChanged();
        }

        public void Dispose()
        {
            Stop();
        }

        private void RaiseChanged()
        {
            var handler = Changed;
            if (handler != null) handler();
        }

        private static string Quote(string path)
        {
            return "\"" + path.TrimEnd('\\') + "\"";
        }
    }
}
