using System;
using System.IO;
using System.Web.Script.Serialization;

namespace Pyre
{
    /// <summary>Settings owned by the host app, saved in %AppData%\Pyre\host.json.</summary>
    public sealed class HostConfig
    {
        public bool LocalServer = true;
        public bool Lan = false;
        public int Port = 7979;
        public bool CloseToTray = true;
        public bool TrayTipShown = false;
        public bool BrowserModeExplained = false;
        public int X = -1;
        public int Y = -1;
        public int Width = 1480;
        public int Height = 920;
        public bool Maximized = false;

        public static string Dir
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Pyre"); }
        }

        private static string FilePath
        {
            get { return Path.Combine(Dir, "host.json"); }
        }

        public static HostConfig Load()
        {
            try
            {
                if (File.Exists(FilePath))
                {
                    var cfg = new JavaScriptSerializer().Deserialize<HostConfig>(File.ReadAllText(FilePath));
                    if (cfg != null) return cfg;
                }
            }
            catch
            {
                // A damaged settings file just means defaults.
            }
            return new HostConfig();
        }

        public void Save()
        {
            try
            {
                Directory.CreateDirectory(Dir);
                File.WriteAllText(FilePath, new JavaScriptSerializer().Serialize(this));
            }
            catch
            {
                // Not being able to save settings should never take the app down.
            }
        }
    }
}
