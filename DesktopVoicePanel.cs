using System;
using System.IO;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Input;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
partial class DesktopChat {
    // Keep app volume changes local to the recording. Never change endpoint or mic gain.
    sealed class VoiceDucking {
        [ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        class Devices {}
        [ComImport,Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IDevices {
            void Skip();
            void GetDefaultAudioEndpoint(int flow,int role,out IEndpoint endpoint);
        }
        [ComImport,Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IEndpoint {
            void Activate(ref Guid iid,int context,IntPtr args,[MarshalAs(UnmanagedType.Interface)]out IManager manager);
        }
        [ComImport,Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IManager {
            void Skip1();void Skip2();
            void GetSessionEnumerator(out ISessions sessions);
        }
        [ComImport,Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ISessions {
            void GetCount(out int count);
            void GetSession(int index,[MarshalAs(UnmanagedType.IUnknown)]out object session);
        }
        [ComImport,Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ISession {
            void GetState(out int state);
            void Skip1();void Skip2();void Skip3();void Skip4();void Skip5();
            void Skip6();void Skip7();void Skip8();void Skip9();void Skip10();
            void GetProcessId(out uint pid);
            [PreserveSig]int IsSystemSoundsSession();
        }
        [ComImport,Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IVolume {
            void SetMasterVolume(float value,ref Guid context);
            void GetMasterVolume(out float value);
            void Skip();
            void GetMute([MarshalAs(UnmanagedType.Bool)]out bool muted);
        }
        readonly System.Collections.Generic.List<Action> undo=new System.Collections.Generic.List<Action>();
        public void Lower(Func<float> read,Action<float> write){
            float original=read(),quiet=original*.30f;
            if(original<=0||original>1)return;
            undo.Add(()=>{if(Math.Abs(read()-quiet)<0.00001f)write(original);});
            write(quiet);
        }
        public void Restore(){
            foreach(var revert in undo)try{revert();}catch(Exception){}
            undo.Clear();
        }
        static void Release(object item){if(item!=null&&Marshal.IsComObject(item))Marshal.ReleaseComObject(item);}
        public static int Visit(Action<Func<float>,Action<float>> visit){
            IDevices devices=null;IEndpoint endpoint=null;IManager manager=null;ISessions sessions=null;
            int found=0;
            try{
                devices=(IDevices)new Devices();
                devices.GetDefaultAudioEndpoint(0,1,out endpoint);
                Guid iid=typeof(IManager).GUID;
                endpoint.Activate(ref iid,23,IntPtr.Zero,out manager);
                manager.GetSessionEnumerator(out sessions);
                int count;sessions.GetCount(out count);
                int self=System.Diagnostics.Process.GetCurrentProcess().Id;
                for(int i=0;i<count;i++){
                    try{
                        object item;sessions.GetSession(i,out item);
                        var session=(ISession)item;
                        int state;session.GetState(out state);
                        if(state!=1||session.IsSystemSoundsSession()!=1)continue;
                        uint pid;session.GetProcessId(out pid);
                        if(pid==0||pid==self)continue;
                        var volume=(IVolume)item;
                        bool muted;volume.GetMute(out muted);
                        if(muted)continue;
                        visit(()=>{float value;volume.GetMasterVolume(out value);return value;},
                              value=>{Guid context=Guid.Empty;volume.SetMasterVolume(value,ref context);});
                        found++;
                    }catch(COMException){}catch(InvalidCastException){}
                }
                return found;
            }finally{Release(sessions);Release(manager);Release(endpoint);Release(devices);}
        }
        public void Start(){
            Restore();
            try{Visit(Lower);}catch(Exception){Restore();}
        }
    }
    readonly VoiceDucking voiceDucking=new VoiceDucking();
    [StructLayout(LayoutKind.Sequential)]
    struct MicSpec {public int hz;public ushort format;public byte channels,silence;public ushort samples,padding;public uint size;public IntPtr callback,user;}
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr LoadLibraryW(string path);
    [DllImport("SDL2.dll",CallingConvention=CallingConvention.Cdecl)] static extern int SDL_InitSubSystem(uint flags);
    [DllImport("SDL2.dll",CallingConvention=CallingConvention.Cdecl)] static extern uint SDL_OpenAudioDevice(IntPtr name,int capture,ref MicSpec spec,IntPtr actual,int changes);
    [DllImport("SDL2.dll",CallingConvention=CallingConvention.Cdecl)] static extern void SDL_PauseAudioDevice(uint device,int pause);
    [DllImport("SDL2.dll",CallingConvention=CallingConvention.Cdecl)] static extern uint SDL_DequeueAudio(uint device,[Out] byte[] data,uint size);
    [DllImport("SDL2.dll",CallingConvention=CallingConvention.Cdecl)] static extern void SDL_CloseAudioDevice(uint device);
    [DllImport("SDL2.dll",CallingConvention=CallingConvention.Cdecl)] static extern int SDL_GetAudioDeviceStatus(uint device);
    static IntPtr audioLib;
    uint micDevice;
    readonly byte[] micBuffer=new byte[8192];
    readonly double[] levels=new double[256];
    readonly System.Windows.Threading.DispatcherTimer micTimer=new System.Windows.Threading.DispatcherTimer();
    MemoryStream voiceAudio;
    Process voiceWorker;
    int voiceVersion,voiceStart,voiceLength,voiceOffset,voiceLast,voicePeak;
    bool voicePending,voiceFinishing;
    string voiceChat,voiceOriginal,voiceCommitted,voicePartial;
    string VoiceDir{get{return Path.Combine(BaseDir,"라이브러리","voice");}}
    void VoiceVisible(bool visible){
        Find<DockPanel>("VoiceBar").Visibility=visible?Visibility.Visible:Visibility.Collapsed;
        foreach(string n in new[]{"TextEntry","ComposerTools"})Find<Grid>(n).Visibility=visible?Visibility.Collapsed:Visibility.Visible;
    }
    void CloseMic(){
        voiceDucking.Restore();
        micTimer.Stop();
        if(micDevice!=0){SDL_CloseAudioDevice(micDevice);micDevice=0;}
    }
    Action<string> mailVoice;
    Action mailSubmit;
    TextBox voiceBox;
    Process gpuVoice;
    readonly System.Threading.SemaphoreSlim voiceLock=new System.Threading.SemaphoreSlim(1,1);
    int gpuLease;
    bool gpuUnavailable;
    async void ReleaseGpuLater(){
        int lease=++gpuLease;
        await Task.Delay(90000);
        if(lease==gpuLease&&voiceAudio==null)DropGpu();
    }
    void DropGpu(){
        var worker=gpuVoice;gpuVoice=null;
        if(worker==null)return;
        ownedProcesses.Remove(worker);
        try{if(!worker.HasExited)worker.Kill();}catch(Exception){}
        worker.Dispose();
    }
    void WarmVoice(){
        gpuLease++;
        if(gpuVoice!=null&&!gpuVoice.HasExited)return;
        DropGpu();
        string script=Path.Combine(VoiceDir,"room_voice.py");
        string python=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Python","Python312","python.exe");
        if(!File.Exists(script)||!File.Exists(python)){gpuUnavailable=true;return;}
        try{
            var info=new ProcessStartInfo(python,"-X utf8 -u \""+script+"\""){WorkingDirectory=VoiceDir,CreateNoWindow=true,UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true};
            gpuVoice=Process.Start(info);ownedProcesses.Add(gpuVoice);
        }catch(Exception){gpuUnavailable=true;DropGpu();}
    }
    async Task<string> DecodeGpu(string file,int version){
        await voiceLock.WaitAsync();
        try{
            if(version!=voiceVersion)return "";
            if(gpuUnavailable||gpuVoice==null)return null;
            var worker=gpuVoice;
            try{
                worker.StandardInput.WriteLine(Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(file)));
                worker.StandardInput.Flush();
                var pending=worker.StandardOutput.ReadLineAsync();
                if(await Task.WhenAny(pending,Task.Delay(30000))!=pending)throw new IOException();
                string result=await pending;
                if(result==null||!result.StartsWith("OK "))throw new IOException();
                return System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(result.Substring(3)));
            }catch(Exception){
                if(worker==gpuVoice){DropGpu();gpuUnavailable=true;}
                return null;
            }
        }finally{voiceLock.Release();}
    }
    string displayedVoice="",targetVoice="";
    void AnimateVoice(){
        if(displayedVoice==targetVoice)return;
        int count=Math.Min(targetVoice.Length,displayedVoice.Length+Math.Max(1,(targetVoice.Length-displayedVoice.Length+4)/5));
        if(count<targetVoice.Length&&Char.IsHighSurrogate(targetVoice[count-1]))count++;
        displayedVoice=targetVoice.Substring(0,count);
        Find<TextBlock>("VoicePreview").Text=displayedVoice;
        Find<ScrollViewer>("VoiceScroll").ScrollToEnd();
    }
    void CancelVoice(){
        voiceDucking.Restore();
        var canceled=mailVoice;mailVoice=null;mailSubmit=null;voiceBox=null;ReleaseGpuLater();
        if(canceled!=null)canceled("");
        voiceVersion++;CloseMic();
        if(voiceAudio!=null)voiceAudio.Dispose();
        voiceAudio=null;voicePending=voiceFinishing=false;
        var p=voiceWorker;voiceWorker=null;
        if(p!=null)StopVoiceWorker(p);
        VoiceVisible(false);
        Find<TextBlock>("VoicePreview").Inlines.Clear();
        voiceOriginal=voiceCommitted=voicePartial=null;
    }
    async void StopVoiceWorker(Process p){try{await DesktopIntegrity.KillTree(p);}catch(InvalidOperationException){}}
    void BindVoice(){
        micTimer.Interval=TimeSpan.FromMilliseconds(50);
        micTimer.Tick+=(s,e)=>VoiceTick();
        On("Mic",StartVoice);
        On("VoiceCancel",()=>{var focus=voiceBox??input;CancelVoice();focus.Focus();});
        On("VoiceStop",()=>FinishVoice(false));On("VoiceSubmit",()=>FinishVoice(true));
        window.PreviewKeyDown+=(s,e)=>{if(voiceAudio!=null&&e.Key==Key.Escape){e.Handled=true;var focus=voiceBox??input;CancelVoice();focus.Focus();}};
        AddPaneGrip(Find<Grid>("Workspace"),true);
    }
    void StartVoice(){
        if(voiceAudio!=null||loading)return;
        try{
            if(audioLib==IntPtr.Zero){
                audioLib=LoadLibraryW(Path.Combine(VoiceDir,"Release","SDL2.dll"));
                if(audioLib==IntPtr.Zero||SDL_InitSubSystem(16)!=0){audioLib=IntPtr.Zero;throw new IOException("마이크를 초기화하지 못했습니다.");}
            }
            var spec=new MicSpec{hz=16000,format=0x8010,channels=1,samples=512};
            micDevice=SDL_OpenAudioDevice(IntPtr.Zero,1,ref spec,IntPtr.Zero,0);
            if(micDevice==0)throw new IOException("마이크를 열 수 없습니다. 입력 장치와 마이크 권한을 확인해 주세요.");
            voiceVersion++;voiceAudio=new MemoryStream();voiceChat=id;voiceOriginal=(voiceBox??input).Text;
            voiceStart=voiceBox==null?input.SelectionStart:voiceOriginal.Length;voiceLength=voiceBox==null?input.SelectionLength:0;
            voiceCommitted=voicePartial="";voicePeak=voiceLast=voiceOffset=0;
            Array.Clear(levels,0,levels.Length);
            Find<Button>("VoiceStop").IsEnabled=true;
            Find<Button>("VoiceSubmit").IsEnabled=false;
            Find<TextBlock>("VoiceState").Text="듣는 중";
            Find<System.Windows.Shapes.Path>("VoiceWave").Data=null;
            gpuUnavailable=false;WarmVoice();
            displayedVoice=targetVoice="";
            VoiceVisible(true);PreviewVoice();DrawWave(0);Find<Button>("VoiceStop").Focus();
            voiceDucking.Start();
            SDL_PauseAudioDevice(micDevice,0);micTimer.Start();
        }catch(Exception ex){CancelVoice();status.Text=ex.Message;}
    }
    void PreviewVoice(){
        string value=voiceOriginal.Substring(0,voiceStart)+voiceCommitted+voicePartial+voiceOriginal.Substring(voiceStart+voiceLength);
        var scroll=Find<ScrollViewer>("VoiceScroll");
        scroll.Visibility=value.Length==0?Visibility.Collapsed:Visibility.Visible;
        if(value.Length>0&&targetVoice.Length==0&&SystemParameters.ClientAreaAnimation)
            scroll.BeginAnimation(UIElement.OpacityProperty,new System.Windows.Media.Animation.DoubleAnimation(0,1,TimeSpan.FromMilliseconds(180)));
        int common=0;
        while(common<displayedVoice.Length&&common<value.Length&&value[common]==displayedVoice[common])common++;
        displayedVoice=displayedVoice.Substring(0,common);
        targetVoice=value;
        if(!SystemParameters.ClientAreaAnimation||value==voiceOriginal)displayedVoice=value;
        Find<TextBlock>("VoicePreview").Text=displayedVoice;
        AnimateVoice();
    }
    double ReadMic(){
        double sum=0;int count=0;
        for(int n=0;n<64;n++){
            int len=(int)SDL_DequeueAudio(micDevice,micBuffer,(uint)micBuffer.Length);
            if(len==0)break;
            voiceAudio.Write(micBuffer,0,len);
            for(int j=0;j+1<len;j+=2){double v=BitConverter.ToInt16(micBuffer,j);sum+=v*v;count++;}
        }
        return count==0?0:Math.Sqrt(sum/count);
    }
    void DrawWave(double rms){
        Array.Copy(levels,1,levels,0,levels.Length-1);
        levels[levels.Length-1]=Math.Min(11,Math.Log(1+Math.Max(0,rms-80)/155)*3.7);
        var path=Find<System.Windows.Shapes.Path>("VoiceWave");
        int count=Math.Min(levels.Length,(int)(path.ActualWidth/5));
        var geo=new StreamGeometry();
        using(var g=geo.Open())for(int i=0;i<count;i++){
            double h=.35+levels[levels.Length-count+i],x=i*5+2;
            g.BeginFigure(new Point(x,13-h),false,false);g.LineTo(new Point(x,13+h),true,false);
        }
        geo.Freeze();path.Data=geo;
    }
    void VoiceTick(){
        try{
            if(voiceAudio==null||voiceFinishing)return;
            if(id!=voiceChat){CancelVoice();return;}
            if(SDL_GetAudioDeviceStatus(micDevice)!=1)throw new IOException("마이크 연결이 끊겼습니다.");
            double rms=ReadMic();
            if(mailVoice!=null&&voiceAudio.Length>=32000*120){FinishVoice(false);return;}
            AnimateVoice();
            DrawWave(rms);
            int end=(int)voiceAudio.Length;
            if(rms>=100)voicePeak=end;
            Find<Button>("VoiceSubmit").IsEnabled=voicePeak>0;
            Find<TextBlock>("VoiceState").Text=voicePending?"인식 중":rms>=100?"음성 감지":"듣는 중";
            if(!voicePending&&end-voiceLast>=(gpuUnavailable?32000:12800)&&voicePeak>voiceOffset&&voicePeak+32000>voiceLast){
                int start=voiceOffset;
                bool commit=end-start>=384000||(end-start>=96000&&end-voicePeak>=19200);
                voiceLast=end;PartialVoice(start,end,commit);
            }else if(!voicePending&&voicePeak<=voiceOffset)voiceOffset=Math.Max(voiceOffset,end-16000);
        }catch(Exception ex){CancelVoice();status.Text=ex.Message;}
    }
    async void PartialVoice(int start,int end,bool commit){
        int version=voiceVersion;voicePending=true;
        try{
            string text=await RecognizeVoice(start,end,version);
            if(version!=voiceVersion||voiceFinishing||voiceChat!=id)return;
            if(text.Length>0){
                voicePartial=text;
                if(commit){voiceCommitted+=text+" ";voicePartial="";voiceOffset=end;}
                PreviewVoice();
            }
        }catch(Exception ex){if(version==voiceVersion&&!voiceFinishing)status.Text="중간 인식 실패 · "+ex.Message;}
        finally{if(version==voiceVersion)voicePending=false;}
    }
    static void SaveVoice(string file,byte[] pcm,int start,int length){
        using(var w=new BinaryWriter(File.Create(file))){
            w.Write(0x46464952);w.Write(36+length);w.Write(0x45564157);w.Write(0x20746d66);
            w.Write(16);w.Write((short)1);w.Write((short)1);w.Write(16000);w.Write(32000);
            w.Write((short)2);w.Write((short)16);w.Write(0x61746164);w.Write(length);w.Write(pcm,start,length);
        }
    }
    async Task<string> RecognizeVoice(int start,int end,int version){
        string file=Path.Combine(Path.GetTempPath(),"gemma-"+Guid.NewGuid()+".wav");
        try{
            SaveVoice(file,voiceAudio.GetBuffer(),start,end-start);
            var accurate=await DecodeGpu(file,version);
            if(version!=voiceVersion)return "";
            if(accurate!=null)return accurate;
            var psi=new ProcessStartInfo(Path.Combine(VoiceDir,"Release","whisper-cli.exe"),"-ng -m base.bin -f \""+file+"\" -l ko -otxt -of \""+file+"\" -nt -t 4"){WorkingDirectory=VoiceDir,UseShellExecute=false,CreateNoWindow=true};
            using(var p=Process.Start(psi)){
                voiceWorker=p;ownedProcesses.Add(p);
                try{
                    if(!await Task.Run(()=>p.WaitForExit(180000))){await DesktopIntegrity.KillTree(p);throw new IOException("음성 인식 시간이 초과됐습니다.");}
                    if(version!=voiceVersion)return "";
                    if(p.ExitCode!=0)throw new IOException("음성 인식에 실패했습니다.");
                    return File.ReadAllText(file+".txt").Trim();
                }finally{ownedProcesses.Remove(p);if(voiceWorker==p)voiceWorker=null;}
            }
        }finally{foreach(string f in new[]{file,file+".txt"})try{File.Delete(f);}catch(IOException){}catch(UnauthorizedAccessException){}}
    }
    async void FinishVoice(bool submit){
        if(voiceAudio==null||voiceFinishing)return;
        voiceFinishing=true;int version=++voiceVersion;
        try{
            Find<Button>("VoiceStop").IsEnabled=Find<Button>("VoiceSubmit").IsEnabled=false;
            if(ReadMic()>=100)voicePeak=(int)voiceAudio.Length;
            CloseMic();
            var old=voiceWorker;voiceWorker=null;if(old!=null)StopVoiceWorker(old);
            Find<TextBlock>("VoiceState").Text="마무리 중";
            string text=voicePeak>0?await RecognizeVoice(0,(int)voiceAudio.Length,version):"";
            if(version!=voiceVersion||id!=voiceChat)return;
            if(mailVoice!=null){
                var receive=mailVoice;var send=mailSubmit;mailVoice=null;CancelVoice();receive(text);
                if(submit&&!String.IsNullOrWhiteSpace(text)&&send!=null)send();return;
            }
            if(text.Length==0){status.Text="인식된 음성이 없습니다.";return;}
            if(input.Text!=voiceOriginal){status.Text="입력 내용이 변경되어 음성을 보내지 않았습니다.";return;}
            input.Select(voiceStart,voiceLength);input.SelectedText=text;input.CaretIndex=voiceStart+text.Length;
            CancelVoice();input.Focus();
            if(submit){if(busy)Enqueue();else await Send();}
        }catch(Exception ex){if(version==voiceVersion||version+1==voiceVersion)status.Text=ex.Message;}
        finally{if(version==voiceVersion){CancelVoice();input.Focus();}}
    }
    Border toolsPane;
    void AddPaneGrip(Grid host,bool left,Border pane=null){
        var grip=new Thumb{Width=6,HorizontalAlignment=left?HorizontalAlignment.Right:HorizontalAlignment.Left,Cursor=Cursors.SizeWE,Background=Brushes.Transparent};
        var shape=new FrameworkElementFactory(typeof(Border));shape.SetValue(Border.BackgroundProperty,Brushes.Transparent);grip.Template=new ControlTemplate(typeof(Thumb)){VisualTree=shape};
        if(left){Grid.SetColumn(grip,1);grip.SetBinding(UIElement.VisibilityProperty,new System.Windows.Data.Binding("Visibility"){Source=Find<FrameworkElement>("PanelSide")});}
        grip.DragDelta+=(s,e)=>{double max=Math.Max(190,window.ActualWidth-160);
            if(left){sideWidth=Math.Max(160,Math.Min(max,sideWidth+e.HorizontalChange));host.ColumnDefinitions[1].Width=new GridLength(sideWidth);PositionInfoPane();}
            else {var target=pane??toolsPane;target.Width=Math.Max(215,Math.Min(max,target.ActualWidth-e.HorizontalChange));}};
        System.Windows.Controls.Panel.SetZIndex(grip,8);host.Children.Add(grip);
    }
}
