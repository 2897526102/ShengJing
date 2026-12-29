using System;
using System.IO;
using System.Collections.Generic;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using System.Text;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("声镜")]
[assembly: AssemblyDescription("视频口型、录音增强与原文核对工作台")]
[assembly: AssemblyProduct("声镜")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

internal static class Program
{
    public static readonly string Home = AppDomain.CurrentDomain.BaseDirectory;
    public static readonly string AppRoot = Path.Combine(Home, "app");
    public static readonly string Native = Path.Combine(AppRoot, "native");
    public static readonly string Python = Path.Combine(AppRoot, "runtime", "python.exe");
    public static readonly string Profile = Path.Combine(Path.GetTempPath(), "SJView-" + Guid.NewGuid().ToString("N"));
    public static bool SelfCheck=false;

    [STAThread]
    public static void Main(string[] args)
    {
        SelfCheck=args.Length==1 && args[0]=="--self-test";
        if(SelfCheck)Environment.ExitCode=20;
        AppDomain.CurrentDomain.AssemblyResolve += (s,e) => {
            string name=new AssemblyName(e.Name).Name;
            if (name!="Microsoft.Web.WebView2.Core" && name!="Microsoft.Web.WebView2.WinForms") return null;
            string file=Path.Combine(Native,name+".dll");
            return File.Exists(file) ? Assembly.LoadFrom(file) : null;
        };
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (!File.Exists(Python) || !File.Exists(Path.Combine(AppRoot,"studio.py")))
        {
            if(SelfCheck)return;
            MessageBox.Show("请完整解压声镜，在 app 目录旁运行 Start.cmd 准备依赖。","声镜",MessageBoxButtons.OK,MessageBoxIcon.Information);
            return;
        }
        try { RunDesktop(args); }
        catch (Exception ex)
        {
            if(SelfCheck){Environment.ExitCode=ex.HResult==0?21:ex.HResult;return;}
            LaunchBrowser();
        }
    }
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void RunDesktop(string[] args)
    {
        CoreWebView2Environment.SetLoaderDllFolderPath(Native);
        using (var w = new MainWindow(args)) { Application.Run(w); }
        // Only the unique temporary browser folder created for this run is removed.
        string folder=Path.GetFullPath(Profile);
        string expected=Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
        if (Path.GetDirectoryName(folder)+Path.DirectorySeparatorChar==expected && Path.GetFileName(folder).StartsWith("SJView-"))
        {
            for(int i=0;i<10 && Directory.Exists(folder);i++)
            {
                try { Directory.Delete(folder,true); break; } catch (IOException) { } catch (UnauthorizedAccessException) { }
                System.Threading.Thread.Sleep(120);
            }
        }
    }
    public static ProcessStartInfo Worker(bool native)
    {
        var si=new ProcessStartInfo(Python, "-B -X utf8 -u studio.py"+(native?" --native":""));
        si.WorkingDirectory=AppRoot;
        si.CreateNoWindow=true;
        si.WindowStyle=ProcessWindowStyle.Hidden;
        si.UseShellExecute=false;
        si.RedirectStandardInput=native;
        si.RedirectStandardOutput=native;
        if(native)si.StandardOutputEncoding=new UTF8Encoding(false);
        return si;
    }
    public static void LaunchBrowser()
    {
        try { Process.Start(Worker(false)); }
        catch {MessageBox.Show("未能启动声镜。请检查文件是否已完整解压，或更换可写入的临时目录。","声镜",MessageBoxButtons.OK,MessageBoxIcon.Error);}
    }
}

internal sealed class MainWindow : Form
{
    private readonly WebView2 view = new WebView2();
    private readonly JavaScriptSerializer json = new JavaScriptSerializer();
    private readonly string[] files;
    private Process worker;
    private string url;
    private bool stopping=false,ready=false,allowClose=false,asking=false;
    private DateTime askTime=DateTime.MinValue;
    private DateTime microphoneUntil=DateTime.MinValue;
    private FormWindowState oldState;
    private Rectangle oldBounds;
    private readonly Label status = new Label();
    private int saving=0;

    public MainWindow(string[] args)
    {
        files=args;
        Text="声镜";
        BackColor=Color.FromArgb(245,245,247);
        AutoScaleMode=AutoScaleMode.None;
        StartPosition=FormStartPosition.CenterScreen;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        float dpi;
        using(var g=Graphics.FromHwnd(IntPtr.Zero))dpi=g.DpiX/96f;
        var r=Screen.PrimaryScreen.WorkingArea;
        int ww=Math.Min(r.Width,(int)(1420*dpi)),hh=Math.Min(r.Height,(int)(956*dpi));
        Size=new Size(ww,hh);
        MinimumSize=new Size(Math.Min(r.Width,(int)(930*dpi)),Math.Min(r.Height,(int)(640*dpi)));
        if(r.Width/dpi<1420 || r.Height/dpi<900)WindowState=FormWindowState.Maximized;
        if(Program.SelfCheck){ShowInTaskbar=false;Opacity=0.01;}
        status.Text="正在打开声镜…";
        status.ForeColor=Color.FromArgb(80,87,101);
        status.Font=new Font("Microsoft YaHei UI",11);
        status.Dock=DockStyle.Fill;
        status.TextAlign=ContentAlignment.MiddleCenter;
        Controls.Add(status);
        view.Dock=DockStyle.Fill;
        view.DefaultBackgroundColor=BackColor;
        view.Visible=false;
        view.AllowExternalDrop=true;
        Controls.Add(view);
        Shown+=Start;
        FormClosing+=OnClosingApp;
        FormClosed+=(s,e)=>Stop();
    }
    private async void Start(object sender, EventArgs args)
    {
        try {
            worker=new Process();
            worker.StartInfo=Program.Worker(true);
            worker.Start();
            var init=worker.StandardOutput.ReadLineAsync();
            var env=await CoreWebView2Environment.CreateAsync(null,Program.Profile,
                new CoreWebView2EnvironmentOptions("--disable-features=msEdgeShoppingAssistant --no-first-run"));
            if(stopping)return;
            var options=env.CreateCoreWebView2ControllerOptions();
            options.IsInPrivateModeEnabled=true;
            options.ProfileName="ShengJing";
            await view.EnsureCoreWebView2Async(env,options);
            if(stopping)return;
            if(await Task.WhenAny(init,Task.Delay(18000))!=init)throw new TimeoutException();
            string first=await init;
            if(String.IsNullOrEmpty(first))throw new IOException("local worker could not start");
            var data=json.Deserialize<Dictionary<string,string>>(first);
            url=data["url"];
            if(!url.StartsWith("http://127.0.0.1:",StringComparison.Ordinal))throw new InvalidDataException();
            var web=view.CoreWebView2;
            web.Settings.AreDevToolsEnabled=false;
            web.Settings.IsStatusBarEnabled=false;
            web.Settings.IsZoomControlEnabled=false;
            web.Settings.AreDefaultContextMenusEnabled=false;
            web.Settings.IsGeneralAutofillEnabled=false;
            web.Settings.IsPasswordAutosaveEnabled=false;
            web.Settings.AreHostObjectsAllowed=false;
            web.Settings.IsWebMessageEnabled=true;
            web.Settings.IsSwipeNavigationEnabled=false;
            web.Settings.AreBrowserAcceleratorKeysEnabled=false;
            web.PermissionRequested+=(s,e)=>{
                // Only our own loopback origin can ask. Every download still
                // requires choosing a file in the native Save As dialog.
                bool own=e.Uri.StartsWith(new Uri(url).GetLeftPart(UriPartial.Authority)+"/",StringComparison.Ordinal);
                bool mic=e.PermissionKind==CoreWebView2PermissionKind.Microphone;
                bool micAllowed=mic && DateTime.UtcNow<microphoneUntil;
                if(mic){microphoneUntil=DateTime.MinValue;e.SavesInProfile=false;}
                e.State=own && (micAllowed || e.PermissionKind==CoreWebView2PermissionKind.ClipboardRead && e.IsUserInitiated ||
                                e.PermissionKind.ToString()=="MultipleAutomaticDownloads")
                   ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
            };
            web.NewWindowRequested+=(s,e)=>e.Handled=true;
            web.NavigationStarting+=(s,e)=>{
                if(!e.Uri.StartsWith(url,StringComparison.Ordinal) && !e.Uri.StartsWith("blob:http://127.0.0.1:",StringComparison.Ordinal))e.Cancel=true;
            };
            web.ContainsFullScreenElementChanged+=(s,e)=>{
                if (web.ContainsFullScreenElement) {
                    oldState=WindowState;oldBounds=Bounds;WindowState=FormWindowState.Normal;
                    FormBorderStyle=FormBorderStyle.None;Bounds=Screen.FromControl(this).Bounds;
                }else{
                    FormBorderStyle=FormBorderStyle.Sizable;Bounds=oldBounds;WindowState=oldState;
                }
            };
            web.WebMessageReceived+=Received;
            web.DownloadStarting+=SaveAs;
            web.DocumentTitleChanged+=(s,e)=>{
                if(!stopping&&!String.IsNullOrWhiteSpace(web.DocumentTitle))Text=web.DocumentTitle;
            };
            web.NavigationCompleted+=(s,e)=>{
                if(e.IsSuccess){status.Visible=false;view.Visible=true;view.BringToFront();view.Focus();}
            };
            web.ProcessFailed+=(s,e)=>{
                if(stopping)return;
                if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited || e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited){
                    allowClose=true;MessageBox.Show("系统网页组件已退出，请重新打开声镜。","声镜");Close();
                }
            };
            web.Navigate(url);
            Listen();
            if(Program.SelfCheck){await CheckStartup();return;}
        }catch(Exception ex){
            if(stopping)return;
            if(Program.SelfCheck){Environment.ExitCode=ex.HResult==0?22:ex.HResult;allowClose=true;Close();return;}
            Program.LaunchBrowser();
            allowClose=true;Close();
        }
    }
    private async void Listen(){
        try{
            while(!stopping){
                string line=await worker.StandardOutput.ReadLineAsync();
                if(stopping)return;
                if(line==null)break;
                if(view.CoreWebView2!=null)view.CoreWebView2.PostWebMessageAsJson(line);
            }
        }catch(Exception){ }
        if(!stopping&&!IsDisposed){
            if(Program.SelfCheck){Environment.ExitCode=23;allowClose=true;Close();return;}
            MessageBox.Show("本机处理服务意外退出，请重新打开声镜。","声镜",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            allowClose=true;Close();
        }
    }
    private async Task CheckStartup(){
        for(int i=0;i<175 && !stopping;i++){
            await Task.Delay(160);
            if(!ready||stopping)continue;
            var web=view.CoreWebView2;
            string ok=await web.ExecuteScriptAsync("document.documentElement.dataset.ready==='true' && document.querySelectorAll('.sentence').length>0 && document.querySelector('#movie').videoWidth>0 && document.querySelector('#lensText').textContent==='口部特写'");
            if(ok!="true")continue;
            await web.ExecuteScriptAsync("document.getElementById('mute').click();document.getElementById('play').click()");
            await Task.Delay(1600);
            string moved=await web.ExecuteScriptAsync("document.getElementById('movie').currentTime>0.85");
            Environment.ExitCode=moved=="true"?0:24;
            break;
        }
        if(!stopping){allowClose=true;Close();}
    }
    private void Open(string path){
        if(!File.Exists(path)||stopping)return;
        try{
            string payload=Convert.ToBase64String(Encoding.UTF8.GetBytes(Path.GetFullPath(path)));
            worker.StandardInput.WriteLine("open "+payload);
            worker.StandardInput.Flush();
        }catch(IOException){ }
    }
    private void Received(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (stopping||!e.Source.StartsWith(url,StringComparison.Ordinal))return;
        string msg;
        try{msg=e.TryGetWebMessageAsString();}catch{return;}
        if(msg=="micOnce"){microphoneUntil=DateTime.UtcNow.AddSeconds(8);return;}
        if(msg=="micOff"){microphoneUntil=DateTime.MinValue;return;}
        if(msg=="ready"){
            ready=true;
            foreach(string path in files)Open(path);
        }else if(msg=="allowExit"){
            allowClose=true;BeginInvoke((Action)(()=>Close()));
        }else if(msg=="cancelExit"){asking=false;}
        else if(msg=="open"){
            BeginInvoke((Action)(()=>{
                using(var dlg=new OpenFileDialog()){
                    dlg.Multiselect=true;dlg.CheckFileExists=true;dlg.RestoreDirectory=true;
                    dlg.Title="选择视频或录音";
                    dlg.Filter="视频和录音|*.mp4;*.mov;*.m4v;*.mpg;*.mpeg;*.mkv;*.avi;*.webm;*.3gp;*.ts;*.mts;*.m2ts;*.wmv;*.flv;*.mp3;*.wav;*.wave;*.ogg;*.opus;*.flac;*.aac;*.m4a;*.wma;*.amr;*.caf;*.aif;*.aiff;*.weba;*.mka;*.oga;*.m4b;*.mpga|所有文件|*.*";
                    if(dlg.ShowDialog(this)==DialogResult.OK)foreach(string name in dlg.FileNames) Open(name);
                }
            }));
        }
    }
    private void SaveAs(object sender, CoreWebView2DownloadStartingEventArgs e)
    {
        var defer=e.GetDeferral();e.Handled=true;
        BeginInvoke((Action)(()=>{
            try{
                string file=Path.GetFileName(e.ResultFilePath);
                string ext=Path.GetExtension(file).ToLowerInvariant();
                string[] allowed={".txt",".srt",".json",".png",".jpg",".wav",".mp3",".mp4",".webm",".ogg",".m4a"};
                if(Array.IndexOf(allowed,ext)<0){e.Cancel=true;return;}
                string savedPath;
                using(var dlg=new SaveFileDialog()){
                    dlg.Title="导出文件";
                    dlg.RestoreDirectory=true;dlg.FileName=file;dlg.Filter="导出文件 (*"+ext+")|*"+ext;
                    dlg.DefaultExt=ext.TrimStart('.');dlg.OverwritePrompt=true;dlg.AddExtension=true;
                    if(dlg.ShowDialog(this)!=DialogResult.OK){e.Cancel=true;return;}
                    savedPath=dlg.FileName;
                }
                if(!String.Equals(Path.GetExtension(savedPath),ext,StringComparison.OrdinalIgnoreCase)){
                    e.Cancel=true;Post(new {error="请使用所选的文件扩展名。"});return;
                }
                e.ResultFilePath=savedPath;
                    var op=e.DownloadOperation;
                    saving+=1;bool complete=false;
                    op.StateChanged+=(s,ev)=>{
                        if(stopping||complete||op.State==CoreWebView2DownloadState.InProgress)return;
                        complete=true;saving=Math.Max(0,saving-1);
                        if(op.State==CoreWebView2DownloadState.Completed){
                            Post(new {saved=Path.GetFileName(savedPath),suggested=file,blob=op.Uri.StartsWith("blob:")?op.Uri:""});
                        }else Post(new {error="导出中断，请检查目标目录的权限和可用空间。"});
                    };
            }catch(Exception){e.Cancel=true;Post(new {error="无法保存文件，请更换保存位置。"});}
            finally{defer.Complete();}
        }));
    }
    private void Post(object msg){
        if(!stopping&&view.CoreWebView2!=null)view.CoreWebView2.PostWebMessageAsJson(json.Serialize(msg));
    }
    private void OnClosingApp(object s,FormClosingEventArgs e){
        if(!allowClose&&ready&&!stopping&&e.CloseReason==CloseReason.UserClosing){
            if(saving>0){e.Cancel=true;Post(new {error="文件正在保存，完成后即可退出。"});return;}
            e.Cancel=true;
            if(!asking){
                asking=true;askTime=DateTime.UtcNow;
                Post(new {action="requestClose"});
            }else if((DateTime.UtcNow-askTime).TotalSeconds>12){
                if(MessageBox.Show("是否强制退出？未保存的内容将丢失。","声镜",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes){
                    allowClose=true;e.Cancel=false;
                }else asking=false;
            }
        }
    }
    private void Stop(){
        if(stopping)return;stopping=true;
        if(worker!=null){
            try{
                if(!worker.HasExited){worker.StandardInput.WriteLine("quit");worker.StandardInput.Close();}
                if(!worker.WaitForExit(6500))worker.Kill();
            }catch(Exception){}
            worker.Dispose();
        }
        view.Dispose();
    }
}
