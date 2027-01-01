using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Threading;
using Map=System.Collections.Generic.Dictionary<string,object>;

// 앱이 스스로 껐다 켜질 때 사용자를 방해하지 않기 (2026-12-23)
// - 화면 코드가 바뀌면 앱은 쉬는 틈에 스스로 껐다 켜집니다. 그 틈을 "맡은 작업이 없을 때"로만 보아서, 사용자가 글을 쓰거나 창을 열어 둔 중에도 꺼졌고
//   다시 켜지면 보던 방이 아니라 맨 위 채팅이 열렸습니다.
partial class DesktopChat {
    DateTime lastTouch=DateTime.MinValue;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr handle);
    // 1분 점검이 재시작해도 되는지 묻습니다. 작은 창이 떠 있거나 방금까지 이 앱을 만졌으면 다음 점검으로 미룹니다.
    // 파일 고르기처럼 Windows가 띄우는 창은 목록에 잡히지 않지만, 떠 있는 동안 이 창이 눌리지 않게 잠급니다.
    bool UserInMiddle(){
        var handle=new System.Windows.Interop.WindowInteropHelper(window).Handle;
        return handle!=IntPtr.Zero&&!IsWindowEnabled(handle)||window.OwnedWindows.OfType<CardWindow>().Any(w=>w.IsVisible)||window.IsActive&&DateTime.UtcNow-lastTouch<TimeSpan.FromSeconds(60);
    }
    void BindReturn(){
        window.PreviewMouseDown+=(s,e)=>lastTouch=DateTime.UtcNow;
        window.PreviewMouseWheel+=(s,e)=>lastTouch=DateTime.UtcNow;
        window.PreviewKeyDown+=(s,e)=>lastTouch=DateTime.UtcNow;
        bool lowered=false,front=true;
        window.Closing+=(s,e)=>{lowered=window.WindowState==WindowState.Minimized;front=window.IsActive;};
        window.Closed+=(s,e)=>KeepLastView(lowered,front);
        // 내려 둔 채 다시 켜졌으면 내려 둔 채로, 다른 창을 쓰던 중이었으면 앞으로 튀어나오지 않게 뜹니다.
        window.SourceInitialized+=(s,e)=>{
            // 사용자가 직접 다시 켠 것이면 평소처럼 앞에 띄웁니다.
            var view=RoomUpdateRequested("재시작후-이어하기")?ReadLastView(false):null;
            if(view==null)return;
            if(Equals(view["front"],false)&&window.WindowState!=WindowState.Maximized)window.ShowActivated=false;
            if(Equals(view["lowered"],true))window.WindowState=WindowState.Minimized;
        };
    }
    static string LastViewFile{get{return Path.Combine(DataDir(),"last-view.json");}}
    void KeepLastView(bool lowered,bool front){
        try{
            var panel=railName=="AI 채팅방"?aiRoom as RoomPanel:null;
            string typed=panel==null||panel.Input==null?"":panel.Input.Text;
            Directory.CreateDirectory(DataDir());
            File.WriteAllText(LastViewFile,json.Serialize(new{at=DateTime.UtcNow.ToString("o"),room=panel==null?"":roomId??"",roomText=typed,chat=id??"",text=input.Text,lowered,front}),new UTF8Encoding(false));
        }catch(Exception x){CrashLog("보던 화면 기억",x);}
    }
    // 2분 안에 다시 켜졌을 때만 돌아갑니다. 한참 뒤에 켜면 예전처럼 맨 위 채팅을 엽니다.
    Map ReadLastView(bool take){
        try{
            if(!File.Exists(LastViewFile))return null;
            var view=json.Deserialize<Map>(File.ReadAllText(LastViewFile));if(take)File.Delete(LastViewFile);
            DateTime at;
            bool fresh=DateTime.TryParse(ReviewField(view,"at"),null,System.Globalization.DateTimeStyles.RoundtripKind,out at)&&DateTime.UtcNow-at.ToUniversalTime()<TimeSpan.FromMinutes(2);
            return fresh?view:null;
        }catch(Exception x){CrashLog("보던 화면 되돌리기",x);return null;}
    }
    string LastViewed(Map view){return view==null?"":ReviewField(view,"room")!=""?ReviewField(view,"room"):ReviewField(view,"chat");}
    // 쓰다 만 글을 같은 자리에 돌려놓습니다. 그 사이 다른 글이 들어 있으면 건드리지 않습니다.
    void RestoreTyped(Map view){
        if(view==null)return;
        string room=ReviewField(view,"room"),roomText=ReviewField(view,"roomText"),text=ReviewField(view,"text");
        if(room!=""&&railName!="AI 채팅방"&&roomText!=""&&!history.Any(r=>ReviewField(r,"id")==room))OpenAiRoom(room);
        var panel=aiRoom as RoomPanel;
        if(room!=""&&roomText!=""&&roomId==room&&panel!=null&&panel.Input!=null&&panel.Input.Text==""){panel.Input.Text=roomText;panel.Input.CaretIndex=roomText.Length;}
        if(text!=""&&input.Text==""&&(id==ReviewField(view,"chat")||room==""&&!history.Any(r=>ReviewField(r,"id")==ReviewField(view,"chat")))){input.Text=text;input.CaretIndex=text.Length;}
    }

    // 예약, 자가시험, 다른 창이 하는 작업을 열어 두면 끝난 뒤에도 "작업 중"으로 굳어 있었습니다. 3초마다 보고, 끝나면 답으로 바꿔 그립니다.
    DispatcherTimer otherWork;
    void WatchOtherWork(string chat){
        if(otherWork!=null)otherWork.Stop();
        string mark=Path.Combine(BaseDir,"대화기록",chat+".pending");
        var mine=otherWork=new DispatcherTimer{Interval=TimeSpan.FromSeconds(3)};
        mine.Tick+=async(s,e)=>{
            if(closed||id!=chat){mine.Stop();return;}
            if(busy||loading||composingText||railName!=""||File.Exists(mark))return;
            mine.Stop();
            try{
                await Refresh();
                if(closed||busy||loading||id!=chat||railName!="")return;
                if(history.Any(r=>ReviewField(r,"id")==chat))await Open(chat);else New();
            }catch(Exception x){status.Text=x.Message;}
        };
        mine.Start();
    }
    // 시험용 채팅처럼 앱 밖에서 생기고 지워진 채팅이 목록에 그대로 남아, 누르면 빈 화면이 나왔습니다. 1분 점검 때 폴더가 바뀌었으면 목록을 새로 읽습니다.
    DateTime listedAt=DateTime.MinValue;
    static DateTime ChatFolderStamp(){
        try{return Directory.GetLastWriteTimeUtc(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"대화기록"));}catch(IOException){return DateTime.MinValue;}
    }
}
