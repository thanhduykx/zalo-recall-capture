// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

[assembly: AssemblyTitle("Zalo Recall")]
[assembly: AssemblyProduct("Zalo Recall")]
[assembly: AssemblyVersion("1.5.0.0")]
internal static class Launcher {
    [STAThread]
    private static int Main(string[] args) {
        bool test = args.Length == 2 && args[0] == "--self-test";
#if ADVANCED
        bool background = args.Length == 1 && args[0] == "--install-background";
        const string installDirectory = "1.5.0-advanced.1";
#elif OFFICIAL_ONLY
        bool background = args.Length == 1 && args[0] == "--install-background";
        const string installDirectory = "1.5.0-official.2";
#else
        bool background = false;
        const string installDirectory = "1.5.0-desktop.1";
#endif
        if (args.Length != 0 && !test && !background) return 2;
        string destination = test ? Path.GetFullPath(args[1]) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "ZaloRecall", installDirectory);
        Form progress = null;
        try {
            if (!test && !background) {
                Application.EnableVisualStyles();
                progress = new Form { Text = "Zalo Recall", Width = 420, Height = 125, StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog, ControlBox = false };
                progress.Controls.Add(new Label { Text = "Đang chuẩn bị Zalo Recall, vui lòng chờ...", AutoSize = true, Left = 24, Top = 28 });
                progress.Show(); Application.DoEvents();
            }
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")) {
                if (stream == null) throw new InvalidDataException("Missing application payload.");
                string digest;
                using (var hash = SHA256.Create()) digest = BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "");
                stream.Position = 0;
                string marker = Path.Combine(destination, ".package-sha256");
                if (!File.Exists(marker) || File.ReadAllText(marker) != digest) {
                    if (Directory.Exists(destination)) throw new IOException("Thư mục cài đặt đã tồn tại nhưng khác bộ phát hành. Hãy sao lưu dữ liệu và đổi tên thư mục: " + destination);
                    string staging = destination + ".staging-" + Guid.NewGuid().ToString("N");
                    Directory.CreateDirectory(staging);
                    using (var archive = new ZipArchive(stream, ZipArchiveMode.Read, true)) {
                        string root = Path.GetFullPath(staging) + Path.DirectorySeparatorChar;
                        foreach (var entry in archive.Entries) {
                            string target = Path.GetFullPath(Path.Combine(root, entry.FullName));
                            if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Invalid archive path.");
                            if (entry.FullName.EndsWith("/")) { Directory.CreateDirectory(target); continue; }
                            Directory.CreateDirectory(Path.GetDirectoryName(target));
                            entry.ExtractToFile(target, false);
                        }
                    }
                    File.WriteAllText(Path.Combine(staging, ".package-sha256"), digest);
                    Directory.Move(staging, destination);
                }
            }
            if (test) {
                var check = new ProcessStartInfo(Path.Combine(destination, "runtime", "node.exe"), "--input-type=module -e \"await import('@jsquash/jxl'); console.log(process.version)\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = destination, RedirectStandardOutput = true, RedirectStandardError = true };
                using (var child = Process.Start(check)) {
                    var stdout = child.StandardOutput.ReadToEndAsync();
                    var stderr = child.StandardError.ReadToEndAsync();
                    if (!child.WaitForExit(30000)) { child.Kill(); throw new TimeoutException("Runtime self-test timed out."); }
                    string output = stdout.GetAwaiter().GetResult() + stderr.GetAwaiter().GetResult();
                    File.WriteAllText(Path.Combine(destination, "self-test.txt"), output);
                    return child.ExitCode;
                }
            }
            string installedLauncher = Path.Combine(destination, "ZaloRecall.exe");
            string currentLauncher = Assembly.GetExecutingAssembly().Location;
            if (!String.Equals(currentLauncher, installedLauncher, StringComparison.OrdinalIgnoreCase)) File.Copy(currentLauncher, installedLauncher, true);
            var start = new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File \"" + Path.Combine(destination, "desktop-launcher.ps1") + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = destination };
#if OFFICIAL_ONLY || ADVANCED
            start.EnvironmentVariables.Remove("PSModulePath");
#endif
            if (background) start.Arguments += " -NoWindow";
            using (var child = Process.Start(start)) {
                if (background) {
                    if (!child.WaitForExit(45000)) return 1;
                    return child.ExitCode;
                }
            }
            return 0;
        } catch (Exception error) {
            if (test) { File.WriteAllText(destination + ".error.txt", error.ToString()); }
            else if (!background) MessageBox.Show(error.Message, "Zalo Recall — Không thể khởi động", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        } finally { if (progress != null) progress.Dispose(); }
    }
}
