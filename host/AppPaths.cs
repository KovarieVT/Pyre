using System;
using System.IO;

namespace Pyre
{
    /// <summary>
    /// Where Pyre keeps its files. Windows normally answers "where is AppData?" directly, but on some
    /// PCs (relocated or damaged profile folders, freshly created accounts) it returns nothing, so
    /// every lookup here has fallbacks and always ends in a full path that can actually be written to.
    /// </summary>
    internal static class AppPaths
    {
        private static string roaming;
        private static string local;

        public static string Roaming
        {
            get { return roaming ?? (roaming = Resolve(Environment.SpecialFolder.ApplicationData, "APPDATA", @"AppData\Roaming")); }
        }

        public static string Local
        {
            get { return local ?? (local = Resolve(Environment.SpecialFolder.LocalApplicationData, "LOCALAPPDATA", @"AppData\Local")); }
        }

        private static string Resolve(Environment.SpecialFolder folder, string variable, string underProfile)
        {
            var candidates = new string[5];
            try { candidates[0] = Environment.GetFolderPath(folder, Environment.SpecialFolderOption.Create); } catch { }
            candidates[1] = Environment.GetEnvironmentVariable(variable);
            var profile = Environment.GetEnvironmentVariable("USERPROFILE");
            if (!string.IsNullOrWhiteSpace(profile)) candidates[2] = Path.Combine(profile, underProfile);
            try { candidates[3] = Path.Combine(Path.GetTempPath(), "PyreData"); } catch { }
            candidates[4] = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data");
            foreach (var c in candidates)
            {
                if (Usable(c)) return c;
            }
            return AppDomain.CurrentDomain.BaseDirectory;
        }

        /// <summary>True for a full path whose folder exists or can be created.</summary>
        public static bool Usable(string path)
        {
            if (string.IsNullOrWhiteSpace(path)) return false;
            try
            {
                if (!Path.IsPathRooted(path) || path.StartsWith(@"\") && !path.StartsWith(@"\\")) return false;
                Directory.CreateDirectory(path);
                return true;
            }
            catch { return false; }
        }
    }
}
