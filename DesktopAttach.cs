using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

// 파일 첨부 (ChatGPT·Claude·Gemini처럼): 사진·동영상·PDF·문서·압축·코드 등 모든 종류, 여러 개(최대 10개).
// 넣는 방법: + 메뉴 '파일 올리기', 창에 끌어다 놓기, Ctrl+V(복사한 파일·캡처한 그림 붙여넣기).
partial class DesktopChat {
    readonly List<string> attachedFiles=new List<string>();
    string[] submittedFiles=new string[0];
    const long MaxFileBytes=2L*1024*1024*1024; // 파일 하나 2GB까지
    void AddFiles(IEnumerable<string> paths){
        int added=0;var skipped=new List<string>();
        foreach(var p in paths){
            if(attachedFiles.Count>=10){skipped.Add(Path.GetFileName(p)+"(10개 초과)");continue;}
            if(Directory.Exists(p)){ // 폴더를 넣으면 안의 파일들을 (최대 10개까지) 첨부
                foreach(var f in Directory.EnumerateFiles(p).Take(10-attachedFiles.Count)){
                    if(new FileInfo(f).Length>MaxFileBytes){skipped.Add(Path.GetFileName(f)+"(2GB 초과)");continue;}
                    if(!attachedFiles.Contains(f)){attachedFiles.Add(f);added++;}
                }
                continue;
            }
            if(!File.Exists(p)){skipped.Add(Path.GetFileName(p));continue;}
            if(new FileInfo(p).Length>MaxFileBytes){skipped.Add(Path.GetFileName(p)+"(2GB 초과)");continue;}
            if(!attachedFiles.Contains(p)){attachedFiles.Add(p);added++;}
        }
        RenderAttachList();SyncControls();
        status.Text=(added>0?"파일 "+added+"개를 붙였어요.":"")+(skipped.Count>0?" 못 붙인 파일: "+String.Join(", ",skipped):"");
        input.Focus();
    }
    void PickFiles(){
        var d=new CardPicker{Multiselect=true,Title="올릴 파일 고르기 (여러 개 가능)",
            Filter="모든 파일|*.*|사진|*.png;*.jpg;*.jpeg;*.gif;*.bmp;*.webp;*.heic|동영상|*.mp4;*.mov;*.avi;*.mkv;*.webm|문서|*.pdf;*.docx;*.xlsx;*.pptx;*.hwpx;*.hwp;*.txt;*.md;*.csv|코드|*.js;*.ts;*.py;*.html;*.css;*.json;*.cs;*.java"};
        if(d.ShowDialog(window)==true)AddFiles(d.FileNames);
    }
    static string FileIcon(string f){
        string e=Path.GetExtension(f).ToLowerInvariant();
        if(new[]{".png",".jpg",".jpeg",".gif",".bmp",".webp",".heic"}.Contains(e))return "🖼";
        if(new[]{".mp4",".mov",".avi",".mkv",".webm",".wmv"}.Contains(e))return "🎬";
        if(new[]{".mp3",".wav",".m4a",".flac",".ogg"}.Contains(e))return "🎵";
        if(e==".pdf")return "📕";
        if(new[]{".xlsx",".xls",".csv",".cell"}.Contains(e))return "📊";
        if(new[]{".pptx",".ppt",".show"}.Contains(e))return "📽";
        if(new[]{".docx",".doc",".hwp",".hwpx",".txt",".md"}.Contains(e))return "📄";
        if(new[]{".zip",".7z",".rar"}.Contains(e))return "🗜";
        return "📎";
    }
    void RenderAttachList(){
        var panel=Find<WrapPanel>("AttachList");if(panel==null)return;
        // 2026-12-08: ChatGPT처럼 첨부를 입력창 안쪽 맨 위에 둡니다(처음 한 번 옮김).
        var frame=Find<Border>("ComposerFrame");var inside=frame==null?null:frame.Child as StackPanel;
        if(inside!=null&&panel.Parent!=inside){var old=panel.Parent as Panel;if(old!=null)old.Children.Remove(panel);inside.Children.Insert(0,panel);panel.Margin=new Thickness(0,0,0,6);}
        panel.Children.Clear();
        panel.Visibility=attachedFiles.Count>0?Visibility.Visible:Visibility.Collapsed;
        foreach(var f in attachedFiles.ToList()){
            string file=f;
            Action remove=()=>{attachedFiles.Remove(file);RenderAttachList();SyncControls();};
            if(FileIcon(file)=="🖼"){
                panel.Children.Add(AttachmentPhotoCard(Path.GetFileName(file),AttachmentPhotoPreview(file),()=>OpenImageEditor(file,false),remove));
                continue;
            }
            var chip=new Border{CornerRadius=new CornerRadius(10),Background=new SolidColorBrush(Color.FromRgb(0xF1,0xF3,0xF5)),BorderBrush=new SolidColorBrush(Color.FromRgb(0xE2,0xE5,0xE8)),BorderThickness=new Thickness(1),Margin=new Thickness(0,0,6,6),Padding=new Thickness(8,4,4,4),ToolTip=file,VerticalAlignment=VerticalAlignment.Top};
            var row=new StackPanel{Orientation=Orientation.Horizontal};
            row.Children.Add(new TextBlock{Text=FileIcon(file),Margin=new Thickness(0,0,4,0),VerticalAlignment=VerticalAlignment.Center});
            string name=Path.GetFileName(file);if(name.Length>28)name=name.Substring(0,25)+"…";
            row.Children.Add(new TextBlock{Text=name,VerticalAlignment=VerticalAlignment.Center,FontSize=12});
            var x=new Button{Content="✕",Padding=new Thickness(6,0,6,0),Margin=new Thickness(4,0,0,0),Background=Brushes.Transparent,BorderThickness=new Thickness(0),Foreground=Brushes.DimGray,ToolTip="빼기"};
            x.Click+=(s,e)=>remove();
            row.Children.Add(x);chip.Child=row;panel.Children.Add(chip);
        }
    }
    static ImageSource AttachmentPhotoPreview(string file){
        try{return ChatBitmap(file,192);}catch{return null;}
    }
    static Grid AttachmentPhotoCard(string name,ImageSource preview,Action edit,Action remove){
        var card=new Grid{Width=96,Height=96,Margin=new Thickness(0,0,10,4)};
        var thumb=new Button{Padding=new Thickness(0),BorderThickness=new Thickness(0),Background=Brushes.Transparent,Cursor=Cursors.Hand,ToolTip="눌러서 편집 (그리기·텍스트·배경 제거·지우기·크기 조정)"};
        thumb.Template=PlainButtonTemplate();
        var tile=new Border{CornerRadius=new CornerRadius(14),BorderBrush=new SolidColorBrush(Color.FromRgb(0xE2,0xE5,0xE8)),BorderThickness=new Thickness(1),Background=new SolidColorBrush(Color.FromRgb(0xF3,0xF4,0xF6)),Width=96,Height=96};
        if(preview!=null)tile.Background=new ImageBrush(preview){Stretch=Stretch.UniformToFill};
        else tile.Child=new TextBlock{Text="🖼",FontSize=28,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};
        thumb.Content=tile;
        System.Windows.Automation.AutomationProperties.SetName(thumb,name+" 편집");
        thumb.Click+=(s,e)=>edit();
        card.Children.Add(thumb);
        var close=new Button{Content="✕",Width=20,Height=20,Padding=new Thickness(0),FontSize=10,Foreground=Brushes.White,Background=new SolidColorBrush(Color.FromRgb(0x6E,0x73,0x78)),BorderThickness=new Thickness(0),
            HorizontalAlignment=HorizontalAlignment.Right,VerticalAlignment=VerticalAlignment.Top,Margin=new Thickness(0,-6,-6,0),Cursor=Cursors.Hand,ToolTip="빼기"};
        close.Template=RoundButtonTemplate();
        System.Windows.Automation.AutomationProperties.SetName(close,name+" 빼기");
        close.Click+=(s,e)=>remove();
        card.Children.Add(close);
        return card;
    }
    static ControlTemplate PlainButtonTemplate(){
        var t=new ControlTemplate(typeof(Button));var cp=new FrameworkElementFactory(typeof(ContentPresenter));t.VisualTree=cp;
        var hover=new Trigger{Property=UIElement.IsMouseOverProperty,Value=true};hover.Setters.Add(new Setter(UIElement.OpacityProperty,.88));t.Triggers.Add(hover);return t;
    }
    static ControlTemplate RoundButtonTemplate(){
        var t=new ControlTemplate(typeof(Button));var bd=new FrameworkElementFactory(typeof(Border));
        bd.SetValue(Border.CornerRadiusProperty,new CornerRadius(10));
        bd.SetBinding(Border.BackgroundProperty,new System.Windows.Data.Binding("Background"){RelativeSource=System.Windows.Data.RelativeSource.TemplatedParent});
        var cp=new FrameworkElementFactory(typeof(ContentPresenter));cp.SetValue(ContentPresenter.HorizontalAlignmentProperty,HorizontalAlignment.Center);cp.SetValue(ContentPresenter.VerticalAlignmentProperty,VerticalAlignment.Center);
        bd.AppendChild(cp);t.VisualTree=bd;return t;
    }
    // 사진 편집: 원본은 그대로 두고, '적용'하면 새 PNG(앱 폴더의 첨부편집)를 만들어 첨부 목록의 그 자리만 바꿉니다.
    // 2026-12-08 (2차): 따로 창을 띄우지 않고 채팅 화면 위에 겹쳐 띄웁니다. 열려 있는 동안 Esc 중지·Ctrl+N 등 메인 단축키는 쉽니다.
    // 대기열에 이미 넣은 메시지는 그때의 파일 경로를 들고 있으므로, 나중에 다시 편집해도 덮어써지지 않습니다.
    // fromChat=true(이미 보낸 사진)면 과거 대화는 그대로 두고 새 첨부로 붙입니다. 적용만으로는 보내지 않습니다.
    bool imageEditorOpen;
    void OpenImageEditor(string file,bool fromChat){
        OpenImageEditor(file,result=>{
            if(!String.IsNullOrEmpty(result)){
                if(String.Equals(result,file,StringComparison.OrdinalIgnoreCase)){if(fromChat)AddFiles(new[]{file});}
                else{
                    int index=fromChat?-1:attachedFiles.IndexOf(file);
                    if(index>=0){attachedFiles[index]=result;RenderAttachList();SyncControls();status.Text="편집한 사진으로 바꿨어요. 원본 파일은 그대로예요.";}
                    else AddFiles(new[]{result});
                }
            }
            input.Focus();
        },message=>status.Text=message);
    }
    void OpenImageEditor(string file,Action<string> finished,Action<string> reportError){
        if(imageEditorOpen)return;
        var workspace=Find<Grid>("Workspace");var root=workspace==null?null:workspace.Parent as Grid;
        if(root==null){reportError("편집 화면을 열 수 없어요.");return;}
        var blurred=new Dictionary<UIElement,System.Windows.Media.Effects.Effect>();
        Action<string> done=result=>{
            imageEditorOpen=false;
            foreach(var pair in blurred)pair.Key.Effect=pair.Value;
            finished(result);
        };
        AttachmentImageEditor editor;
        try{editor=new AttachmentImageEditor(window,file,Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"첨부편집"),done);}
        catch(Exception x){reportError("이 사진은 편집할 수 없어요: "+x.Message);return;}
        // ChatGPT처럼 채팅 화면 위에 겹쳐 띄우고 뒤는 흐리게 합니다.
        foreach(UIElement child in root.Children){blurred[child]=child.Effect;child.Effect=new System.Windows.Media.Effects.BlurEffect{Radius=10};}
        if(root.RowDefinitions.Count>0)Grid.SetRowSpan(editor,root.RowDefinitions.Count);
        if(root.ColumnDefinitions.Count>0)Grid.SetColumnSpan(editor,root.ColumnDefinitions.Count);
        System.Windows.Controls.Panel.SetZIndex(editor,100);
        // 창 옮기는 자리에 걸친 버튼도 눌리게 합니다(ShowChatPhoto와 같은 까닭).
        System.Windows.Shell.WindowChrome.SetIsHitTestVisibleInChrome(editor,true);
        imageEditorOpen=true;root.Children.Add(editor);
    }
    // 창 전체에 끌어다 놓기 + Ctrl+V 붙여넣기
    void EnableFileDrop(){
        window.AllowDrop=true;
        window.PreviewDragOver+=(s,e)=>{if(e.Data.GetDataPresent(DataFormats.FileDrop)&&!loading){e.Effects=DragDropEffects.Copy;e.Handled=true;}};
        window.PreviewDrop+=(s,e)=>{if(e.Data.GetDataPresent(DataFormats.FileDrop)&&!loading){AddFiles((string[])e.Data.GetData(DataFormats.FileDrop));e.Handled=true;}};
        input.PreviewKeyDown+=(s,e)=>{
            if(e.Key==Key.V&&Keyboard.Modifiers==ModifierKeys.Control&&!loading){
                try{
                    if(Clipboard.ContainsFileDropList()){AddFiles(Clipboard.GetFileDropList().Cast<string>());e.Handled=true;}
                    else if(Clipboard.ContainsImage()){ // 캡처한 그림 → 임시 PNG 파일로 저장해서 첨부
                        var img=Clipboard.GetImage();string dir=Path.Combine(Path.GetTempPath(),"LocalGemma");Directory.CreateDirectory(dir);
                        string f=Path.Combine(dir,"붙여넣은 그림 "+DateTime.Now.ToString("HHmmss")+"-"+Guid.NewGuid().ToString("N")+".png");
                        using(var fs=File.Create(f)){var enc=new System.Windows.Media.Imaging.PngBitmapEncoder();enc.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(img));enc.Save(fs);}
                        AddFiles(new[]{f});e.Handled=true;
                    }
                }catch(Exception x){status.Text="붙여넣기 실패: "+x.Message;}
            }
        };
    }
}
