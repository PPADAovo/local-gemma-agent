using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using System.Windows.Controls;
using System.Windows.Media;
using System.Web.Script.Serialization;

partial class DesktopChat {
    const string ReleaseRoot="https://github.com/PPADAovo/local-gemma-releases/releases/";
    readonly DispatcherTimer releaseClock=new DispatcherTimer();
    string installer,expectedHash;
    bool checkingRelease;
    string installedCommit;
    string[] availableRelease;
    long installedBuild;
    DateTime checkAfter;

    void BindAppUpdates(){
        var path=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"release-version.txt");
        try{
            if(File.Exists(path)){
                var lines=File.ReadAllLines(path);
                if(lines.Length>=2&&Regex.IsMatch(lines[1],"^[a-f0-9]{40}$")){
                    installedCommit=lines[1];long.TryParse(lines[0],out installedBuild);
                }
            }
        }catch(IOException){}
        // Local builds have no release manifest. Releases use Unix milliseconds.
        if(!File.Exists(path)){
            var built=File.GetLastWriteTimeUtc(typeof(DesktopChat).Assembly.Location);
            installedBuild=(built.Ticks-new DateTime(1970,1,1).Ticks)/TimeSpan.TicksPerMillisecond;
        }
        On("RailUpdate",async ()=>{
            if(!checkingRelease&&availableRelease!=null&&installer==null)
                await DownloadRelease(availableRelease);
        });
        window.Loaded+=(s,e)=>{
            if(installedBuild<=0||testRpc!=null)return;
            checkAfter=DateTime.UtcNow.AddSeconds(10);
            releaseClock.Interval=TimeSpan.FromSeconds(10);
            releaseClock.Tick+=async(a,b)=>{
                if(installer!=null)ApplyRelease();
                else if(!checkingRelease&&DateTime.UtcNow>=checkAfter)await CheckRelease();
            };
            releaseClock.Start();
        };
        window.Closed+=(s,e)=>releaseClock.Stop();
    }
    internal static string[] VerifyRelease(string envelope){
        var parts=envelope.Trim().Split('.');
        if(parts.Length!=2)throw new InvalidDataException();
        var body=Convert.FromBase64String(parts[0]);
        using(var reader=new StreamReader(typeof(DesktopChat).Assembly.GetManifestResourceStream("ReleaseKey")))
        using(var cert=new X509Certificate2(Convert.FromBase64String(reader.ReadToEnd())))
        using(var rsa=cert.GetRSAPublicKey()){
            if(!rsa.VerifyData(body,Convert.FromBase64String(parts[1]),HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1))
                throw new CryptographicException("서명 확인 실패");
        }
        var fields=Encoding.ASCII.GetString(body).Split('|');
        if(fields.Length!=4||!Regex.IsMatch(fields[0],@"\A[0-9]{10,15}\z")||
            !Regex.IsMatch(fields[1],@"\A[A-F0-9]{64}\z")||!Regex.IsMatch(fields[2],@"\A[a-f0-9]{40}\z"))
            throw new InvalidDataException();
        return fields;
    }
    static void CheckPackage(Stream stream,string hash){
        using(var sha=SHA256.Create())
            if(BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","")!=hash)
                throw new InvalidDataException("설치 파일 검증 실패");
    }
    void ShowRelease(string[] fields){
        availableRelease=fields!=null&&installedBuild>0&&long.Parse(fields[0])>installedBuild?fields:null;
        Find<Button>("RailUpdate").Visibility=availableRelease==null?Visibility.Collapsed:Visibility.Visible;
    }
    async Task CheckRelease(){
        checkingRelease=true;
        checkAfter=DateTime.UtcNow.AddHours(3);
        try{
            using(var client=new WebClient()){
                client.Headers["User-Agent"]="LocalGemma-Updater";
                var fields=VerifyRelease(await client.DownloadStringTaskAsync(ReleaseRoot+"latest/download/update.txt"));
                if(!closed)ShowRelease(fields);
            }
        }catch(Exception){
            if(!closed)ShowRelease(null);
            checkAfter=DateTime.UtcNow.AddMinutes(30);
        }finally{checkingRelease=false;}
    }
    async Task DownloadRelease(string[] fields){
        checkingRelease=true;
        var button=Find<Button>("RailUpdate");
        button.IsEnabled=false;
        string temp=null;
        try{
            using(var client=new WebClient()){
                client.Headers["User-Agent"]="LocalGemma-Updater";
                status.Text="새 버전 다운로드 중…";
                temp=Path.Combine(Path.GetTempPath(),"LocalGemma-"+Guid.NewGuid().ToString("N")+".exe");
                await client.DownloadFileTaskAsync(new Uri(ReleaseRoot+"download/v"+fields[0]+"/LocalGemma-Setup.exe"),temp);
                using(var stream=File.OpenRead(temp))CheckPackage(stream,fields[1]);
                expectedHash=fields[1];installer=temp;temp=null;
                button.Visibility=Visibility.Collapsed;
                status.Text="새 버전 준비 완료 · 작업과 입력이 끝나면 설치 후 다시 시작합니다.";
            }
        }catch(Exception ex){
            checkAfter=DateTime.UtcNow.AddMinutes(30);
            status.Text="다운로드 실패 · "+ex.Message;
        }finally{checkingRelease=false;button.IsEnabled=true;if(temp!=null)try{File.Delete(temp);}catch(IOException){}}
    }
    internal class ReleaseChange {
        public string sha {get;set;}
        public string title {get;set;}
        public string[] files {get;set;}
    }
    const string SourceRoot="https://github.com/PPADAovo/local-gemma/";
    static Button UpdateLink(string label,string url){
        var link=new Button{Content=label,Foreground=Brushes.RoyalBlue,Background=Brushes.Transparent,
            BorderThickness=new Thickness(0),Cursor=System.Windows.Input.Cursors.Hand,Padding=new Thickness(0,6,12,6)};
        link.Click+=(s,e)=>{try{Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}catch{MessageBox.Show(url);}};
        return link;
    }
    bool ConfirmRelease(string[] info,bool current=false){
        var changes=new JavaScriptSerializer().Deserialize<ReleaseChange[]>(Encoding.UTF8.GetString(Convert.FromBase64String(info[3])));
        var dialog=new Window{Title="PPADA 에이전트 업데이트",Owner=window,Width=560,Height=520,
            MaxHeight=SystemParameters.WorkArea.Height-32,WindowStartupLocation=WindowStartupLocation.CenterOwner,
            Background=Brushes.White,Foreground=Brushes.Black,ShowInTaskbar=false};
        var root=new DockPanel{Margin=new Thickness(22)};
        dialog.Content=root;
        var heading=new TextBlock{Text=current?"최신 버전을 사용 중입니다":"새 버전을 설치하시겠습니까?",FontSize=21,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,0,0,12)};
        DockPanel.SetDock(heading,Dock.Top);root.Children.Add(heading);
        var footer=new StackPanel();
        DockPanel.SetDock(footer,Dock.Bottom);root.Children.Add(footer);
        footer.Children.Add(new TextBlock{Text="설치를 누르면 다운로드합니다. 작업과 입력이 끝난 뒤 앱이 다시 시작됩니다.",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,12,0,10)});
        var buttons=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
        var later=new Button{Content="나중에",IsCancel=true,Width=94,Height=34};
        var install=new Button{Content="설치",Width=94,Height=34,Background=Brushes.Black,Foreground=Brushes.White,Margin=new Thickness(8,0,0,0)};
        install.Click+=(s,e)=>dialog.DialogResult=true;
        buttons.Children.Add(later);buttons.Children.Add(install);footer.Children.Add(buttons);
        var list=new StackPanel();
        root.Children.Add(new ScrollViewer{Content=list,VerticalScrollBarVisibility=ScrollBarVisibility.Auto});
        if(current){
            footer.Children[0].Visibility=Visibility.Collapsed;
            later.Content="닫기";
            install.Visibility=Visibility.Collapsed;
        }
        list.Children.Add(new TextBlock{Text="현재 "+installedCommit.Substring(0,7)+(current?"  ·  최근 변경 내역":"  →  새 버전 "+info[2].Substring(0,7))});
        var links=new WrapPanel();
        links.Children.Add(UpdateLink("GitHub 배포 페이지",ReleaseRoot+"tag/v"+info[0]));
        if(!current)links.Children.Add(UpdateLink("전체 코드 비교",SourceRoot+"compare/"+installedCommit+"..."+info[2]));
        list.Children.Add(links);
        list.Children.Add(new TextBlock{Text="원본 코드 링크는 비공개 저장소 접근 권한이 필요합니다.",Foreground=Brushes.DimGray});
        foreach(var item in changes){
            if(!current&&item.sha==installedCommit)break;
            if(!Regex.IsMatch(item.sha,"^[a-f0-9]{40}$"))throw new InvalidDataException();
            list.Children.Add(new TextBlock{Text=item.title,TextWrapping=TextWrapping.Wrap,FontSize=16,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,16,0,0)});
            list.Children.Add(UpdateLink(item.sha.Substring(0,7)+" · GitHub에서 코드 보기",SourceRoot+"commit/"+item.sha));
            list.Children.Add(new Expander{Header="변경 파일 "+item.files.Length+"개  ·  추가 / 삭제",IsExpanded=list.Children.Count==5,
                Content=new TextBlock{Text=String.Join(Environment.NewLine,item.files),TextWrapping=TextWrapping.Wrap,Margin=new Thickness(8),LineHeight=22}});
        }
        return dialog.ShowDialog()==true;
    }
    void ApplyRelease(){
        if(closed||checkingRelease||installer==null||busy||stopping||loading||updating||parallelChat!=null||
           ownedProcesses.Count!=0||queue.Count!=0||drafts.Count!=0||input.Text.Length!=0||attachedFiles.Count!=0||
           attachment.Length!=0||Application.Current.Windows.Count!=1||!window.IsEnabled){
            if(!closed)status.Text="작업과 입력을 마치면 업데이트합니다.";
            return;
        }
        try{
            using(var file=File.OpenRead(installer)){
                CheckPackage(file,expectedHash);
                var args="/SILENT /NORESTART /NOCLOSEAPPLICATIONS /UPDATEPID="+Process.GetCurrentProcess().Id+
                    " /DIR=\""+AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\')+"\"";
                Process.Start(new ProcessStartInfo(installer,args){UseShellExecute=false});
            }
            releaseClock.Stop();
            window.Close();
        }catch(Exception ex){installer=null;ShowRelease(availableRelease);status.Text="업데이트 실패 · "+ex.Message;}
    }
}
