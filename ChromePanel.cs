using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

using System.Web.Script.Serialization;
using System.Collections.Generic;

sealed class ChromePanel : Panel {
    delegate bool WindowVisitor(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visitor, IntPtr data);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window,int index);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr window,int index,int value);
    [DllImport("user32.dll",SetLastError=true)] static extern IntPtr SetParent(IntPtr child,IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr child);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window,uint message,IntPtr w,IntPtr l);
    IntPtr chrome;
    IntPtr detached;
    int originalStyle;
    bool roomWindow;
    public void AttachRoomWindow(IntPtr found,string ticket){
        if(!MatchesWindow(found,"GemmaWorkTab-"+ticket))throw new InvalidOperationException("AI 작업 창을 확인할 수 없습니다.");
        originalStyle=GetWindowLong(found,Style);
        IntPtr parent=Handle;
        SetWindowLong(found,Style,(originalStyle & ~unchecked((int)0xA0CF0000)) | 0x40000000);
        SetParent(found,parent);
        if(GetParent(found)!=parent){SetWindowLong(found,Style,originalStyle);throw new InvalidOperationException("AI 작업 창 연결 실패");}
        roomWindow=true;chrome=found;WorkTabTicket=ticket;
        SetWindowPos(chrome,IntPtr.Zero,0,0,Math.Max(960,ClientSize.Width),Math.Max(720,ClientSize.Height),0x74);
        Fit();
    }
    public void ReleaseRoomWindow(){
        if(!roomWindow)return;
        if(chrome!=IntPtr.Zero&&IsHandleCreated&&GetParent(chrome)==Handle){
            SetWindowPos(chrome,IntPtr.Zero,0,0,0,0,0x97);
            SetParent(chrome,IntPtr.Zero);
        }
        chrome=IntPtr.Zero;WorkTabTicket=null;
    }
    public bool RestorePanel(){
        if(chrome!=IntPtr.Zero && GetParent(chrome)==Handle)return true;
        // Reattachment goes through the extension ownership check again.
        return false;
    }
    int detachedPid;
    const int Style=-16;
    public void Detach(){
        if(roomWindow){ReleaseRoomWindow();return;}
        if(chrome==IntPtr.Zero)return;
        var r=Screen.FromHandle(Handle).WorkingArea;
        SetParent(chrome,IntPtr.Zero);
        if(GetParent(chrome)==Handle)throw new InvalidOperationException("Chrome 창을 분리하지 못했습니다.");
        SetWindowLong(chrome,Style,originalStyle);
        SetWindowPos(chrome,IntPtr.Zero,r.Left+30,r.Top+30,Math.Min(1000,r.Width-60),Math.Min(800,r.Height-60),0x60);
        detached=chrome;GetWindowThreadProcessId(detached,out detachedPid);
        chrome=IntPtr.Zero;
        string ticket=WorkTabTicket;WorkTabTicket=null;
        if(!String.IsNullOrEmpty(ticket))NotifyDetached(ticket);
    }
    async void NotifyDetached(string ticket){
        try{await Request("detach",ticket);}
        catch(Exception ex){Debug.WriteLine("Chrome 작업창 분리 알림 실패: "+ex.Message);}
    }
    void ClosePage(){
        // A panel borrows the owned window; disposing UI must not close its tabs.
        if(chrome!=IntPtr.Zero && GetParent(chrome)==Handle)Detach();
        chrome=IntPtr.Zero;
    }
    protected override void Dispose(bool disposing){if(disposing)ClosePage();base.Dispose(disposing);}
    protected override void OnResize(EventArgs e){base.OnResize(e);Fit();}
        [StructLayout(LayoutKind.Sequential)]
    struct WindowRect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out WindowRect rect);
    [DllImport("user32.dll")] static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string className,string title);
    readonly Timer layoutTimer=new Timer{Interval=200};
    // Chrome's window title follows the visible page. When it settles on a new value the
    // pane asks the extension which address that page has (see DesktopBrowserPane).
    public event Action PageChanged;
    string seenTitle="",settledTitle="";DateTime seenAt;
    void WatchTitle(){
        if(chrome==IntPtr.Zero||GetParent(chrome)!=Handle)return;
        var text=new StringBuilder(512);GetWindowText(chrome,text,text.Capacity);string title=text.ToString();
        if(title.StartsWith("GemmaWorkTab-",StringComparison.Ordinal))return;
        if(title!=seenTitle){seenTitle=title;seenAt=DateTime.UtcNow;return;}
        if(title==settledTitle||(DateTime.UtcNow-seenAt).TotalMilliseconds<800)return;
        settledTitle=title;
        if(PageChanged!=null)PageChanged();
    }
    public ChromePanel(){
        layoutTimer.Tick+=(s,e)=>{Fit();WatchTitle();};
        VisibleChanged+=(s,e)=>layoutTimer.Enabled=Visible;
        Disposed+=(s,e)=>layoutTimer.Dispose();
    }
    void Fit(){
        if(chrome==IntPtr.Zero || !IsHandleCreated || GetParent(chrome)!=Handle)return;
        if(roomWindow&&(!Visible||ClientSize.Width<100||ClientSize.Height<100))return;
        WindowRect frame,host,viewport;
        if(!GetWindowRect(chrome,out frame)||!GetWindowRect(Handle,out host))return;
        var renderer=FindWindowEx(chrome,IntPtr.Zero,"Chrome_RenderWidgetHostHWND",null);
        int inset=0;
        if(renderer!=IntPtr.Zero && GetWindowRect(renderer,out viewport) && viewport.Bottom>viewport.Top)
            inset=Math.Max(0,Math.Min(300,viewport.Top-frame.Top));
        int height=ClientSize.Height+inset;
        if(frame.Left==host.Left && frame.Top==host.Top-inset &&
           frame.Right-frame.Left==ClientSize.Width && frame.Bottom-frame.Top==height)return;
        SetWindowPos(chrome,IntPtr.Zero,0,-inset,ClientSize.Width,height,0x34);
    }
    public string WorkTabTicket {get;private set;}
    void EnsureLive(){if(IsDisposed||Disposing)throw new ObjectDisposedException("ChromePanel");}
    static bool CanReuseWindow(string ticket,IntPtr window,IntPtr parent,IntPtr host){
        Guid owned;
        return Guid.TryParse(ticket,out owned)&&window!=IntPtr.Zero&&host!=IntPtr.Zero&&parent==host;
    }
    readonly System.Threading.SemaphoreSlim navigation=new System.Threading.SemaphoreSlim(1,1);
    static string PaneMarker(Dictionary<string,object> data,string expectedTicket){
        Guid ticket;object value;
        if(!data.TryGetValue("ticket",out value)||!Guid.TryParse(Convert.ToString(value),out ticket))throw new InvalidDataException("작업 브라우저 소유 정보를 확인하지 못했습니다.");
        if(!String.IsNullOrEmpty(expectedTicket)&&ticket.ToString()!=expectedTicket)throw new InvalidDataException("다른 작업 브라우저가 응답했습니다.");
        string marker=data.TryGetValue("marker",out value)?Convert.ToString(value):"";
        if(marker!="GemmaWorkTab-"+ticket.ToString()||!data.ContainsKey("id"))throw new InvalidDataException("작업 브라우저 창 식별자가 올바르지 않습니다.");
        return marker;
    }
    async Task<Dictionary<string,object>> Request(string action,string ticket=null,Uri url=null){
        var info=new ProcessStartInfo("node.exe","work-tab-client.mjs --pane chrome"){
            WorkingDirectory=AppDomain.CurrentDomain.BaseDirectory,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
        var serializer=new JavaScriptSerializer{MaxJsonLength=2*1024*1024};
        using(var process=Process.Start(info)){
            var output=process.StandardOutput.ReadToEndAsync();var errors=process.StandardError.ReadToEndAsync();
            await process.StandardInput.WriteAsync(serializer.Serialize(new{action,ticket,url=url==null?null:url.AbsoluteUri}));process.StandardInput.Close();
            var exited=Task.Run(()=>process.WaitForExit());
            if(await Task.WhenAny(exited,Task.Delay(45000))!=exited){try{process.Kill();}catch{}throw new TimeoutException("Chrome 작업창 연결이 지연되고 있습니다. 확장 연결 상태를 확인해 주세요.");}
            await exited;string text=await output,error=await errors;
            if(process.ExitCode!=0)throw new InvalidOperationException(String.IsNullOrWhiteSpace(error)?"Chrome 작업 탭 확장에 연결하지 못했습니다.":error.Trim());
            return serializer.Deserialize<Dictionary<string,object>>(text);
        }
    }
    bool MatchesWindow(IntPtr window,string marker){
        if(window==IntPtr.Zero)return false;
        var title=new StringBuilder(512);GetWindowText(window,title,title.Capacity);
        if(!title.ToString().StartsWith(marker+" - ",StringComparison.Ordinal)&&title.ToString()!=marker)return false;
        int pid;GetWindowThreadProcessId(window,out pid);
        try{using(var process=Process.GetProcessById(pid))return process.ProcessName=="chrome";}catch(ArgumentException){return false;}
    }
    async Task Attach(string action,string ticket){
        EnsureLive();
        var data=await Request(action,ticket);string marker=PaneMarker(data,ticket);
        string owned=Convert.ToString(data["ticket"]);
        Exception failure=null;
        try{
        EnsureLive();
        IntPtr found=MatchesWindow(chrome,marker)?chrome:MatchesWindow(detached,marker)?detached:IntPtr.Zero;
        for(int i=0;i<80 && found==IntPtr.Zero;i++){
            await Task.Delay(100);
            EnsureLive();
            EnumWindows(delegate(IntPtr candidate,IntPtr unused){if(!MatchesWindow(candidate,marker))return true;found=candidate;return false;},IntPtr.Zero);
        }
        if(found==IntPtr.Zero)throw new TimeoutException("확장이 만든 Chrome 작업창을 찾지 못했습니다. 개인 창은 연결하지 않았습니다.");
        if(found!=chrome){
            ClosePage();originalStyle=GetWindowLong(found,Style);
            SetWindowLong(found,Style,(originalStyle & ~unchecked((int)0x80CF0000)) | 0x40000000);
            SetParent(found,Handle);
            if(GetParent(found)!=Handle){SetWindowLong(found,Style,originalStyle);throw new InvalidOperationException("Chrome 작업창을 패널에 연결하지 못했습니다.");}
            chrome=found;detached=IntPtr.Zero;
        }
        WorkTabTicket=owned;Fit();
        }catch(Exception error){failure=error;}
        await Request("activate",owned);
        if(failure!=null)System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
    }
    public async Task AttachOwnedTicket(string ticket){
        await navigation.WaitAsync();try{await Attach("attach",ticket);}finally{navigation.Release();}
    }
    // Returns the address the extension knows for the owned page, or null when it cannot see it.
    public async Task<Tuple<Uri,string,string>> Status(){
        EnsureLive();string ticket=WorkTabTicket;
        if(String.IsNullOrEmpty(ticket))return null;
        await navigation.WaitAsync();try{
            EnsureLive();var data=await Request("status",ticket);object value;Uri url;
            if(data==null||!data.TryGetValue("url",out value)||!Uri.TryCreate(Convert.ToString(value),UriKind.Absolute,out url)||(url.Scheme!="https"&&url.Scheme!="http"))return null;
            string title=data.TryGetValue("title",out value)?Convert.ToString(value):"";
            return Tuple.Create(url,title??"",data.TryGetValue("icon",out value)?Convert.ToString(value):"");
        }finally{navigation.Release();}
    }
    public async Task NavigateCommand(int command){
        EnsureLive();
        if(String.IsNullOrEmpty(WorkTabTicket))return;
        await navigation.WaitAsync();try{EnsureLive();await Request(command==1?"back":command==2?"forward":"reload",WorkTabTicket);if(PageChanged!=null)PageChanged();}finally{navigation.Release();}
    }
    public async Task Open(Uri url){
        EnsureLive();
        if(url==null||(url.Scheme!="https"&&url.Scheme!="http"))throw new InvalidDataException("웹 주소가 올바르지 않습니다.");
        await navigation.WaitAsync();try{
            EnsureLive();
            // The extension still validates the ticket and owned tabs for navigate.
            // Only a new or detached native window needs the marker handshake again.
            if(!CanReuseWindow(WorkTabTicket,chrome,GetParent(chrome),IsHandleCreated?Handle:IntPtr.Zero))await Attach("open",WorkTabTicket);
            EnsureLive();await Request("navigate",WorkTabTicket,url);
        }finally{navigation.Release();}
    }
}
