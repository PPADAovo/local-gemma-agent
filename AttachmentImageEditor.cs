using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Ink;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using IOPath=System.IO.Path;
using IOFile=System.IO.File;
using ShapePath=System.Windows.Shapes.Path;
using ShapeRect=System.Windows.Shapes.Rectangle;
using ShapeEllipse=System.Windows.Shapes.Ellipse;

// 2026-12-08: 첨부 사진 편집기 (ChatGPT 첨부 편집처럼).
// 마크업(펜·형광펜·텍스트·도형·색·지우개), 지우기(사진을 투명하게/복원), 배경 제거(로컬 rembg), 크기 조정(비율 자르기·픽셀 크기).
// 원칙: 원본 파일은 절대 건드리지 않고, '적용'하면 새 PNG를 만들어 그 경로를 돌려줍니다. 적용해도 메시지는 보내지 않습니다.
// 좌표는 모두 원본 사진 픽셀 기준(EXIF 방향 보정 후)이고, 확대·축소·Windows 배율은 보기 변환일 뿐이라 저장 위치가 바뀌지 않습니다.

// 펜 이외의 편집 개체(도형·텍스트). 도형은 A→B 사각 영역, 선·화살표는 A에서 B로.
class EditMark {
    public string Kind;
    public Point A, B;
    public Color Color;
    public double Width=4;
    public string Text="";
    public double FontSize=40;
    public EditMark Clone(){return (EditMark)MemberwiseClone();}
    public Rect Bounds{get{return new Rect(A,B);}}
}

// 실행 취소 한 칸. 마스크 배열은 바꿀 때마다 새로 복사하므로(쓰기 시 복사) 여기서 같은 배열을 공유해도 안전합니다.
class EditState {
    public StrokeCollection Ink;
    public List<EditMark> Marks;
    public byte[] Mask;
    public Int32Rect Crop;
    public int OutW, OutH;
}

// 2026-12-08 (2차): ChatGPT처럼 따로 창을 띄우지 않고 채팅 창 위에 겹쳐 띄웁니다(뒤 채팅은 흐리게). 끝나면 finished(결과 경로 또는 null)를 부릅니다.
class AttachmentImageEditor : Grid {
    readonly Window owner;
    readonly Action<string> finished;
    bool closed;
    readonly string sourcePath, outputDir;
    readonly int W, H;
    readonly byte[] basePixels; // Bgra32, 원본 그대로 (투명도 포함)
    byte[] mask;                // 픽셀마다 남길 정도 0~255. null이면 전부 255
    readonly WriteableBitmap composite;
    Int32Rect crop;
    int outW, outH;
    List<EditMark> marks=new List<EditMark>();
    readonly List<EditState> history=new List<EditState>();
    int at=-1;
    bool inkDirty;

    // 화면 구성
    readonly ScrollViewer scroller=new ScrollViewer{HorizontalScrollBarVisibility=ScrollBarVisibility.Auto,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Background=new SolidColorBrush(Color.FromRgb(0xEC,0xEE,0xF1)),Focusable=false};
    readonly Grid zoomHost=new Grid();
    readonly ScaleTransform zoom=new ScaleTransform(1,1);
    readonly Grid artboard=new Grid{ClipToBounds=true};
    readonly Image photo=new Image{Stretch=Stretch.Fill};
    readonly InkCanvas ink=new InkCanvas{Background=Brushes.Transparent};
    readonly Canvas markLayer=new Canvas{IsHitTestVisible=false};
    readonly Canvas hit=new Canvas{Background=Brushes.Transparent};
    readonly Canvas overlay=new Canvas{IsHitTestVisible=false};
    readonly Canvas editLayer=new Canvas();
    readonly TextBlock info=new TextBlock{Foreground=new SolidColorBrush(Color.FromRgb(0x5B,0x62,0x69)),FontSize=12,VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis};
    readonly TextBlock zoomLabel=new TextBlock{FontSize=12,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,0,6,0),MinWidth=40,TextAlignment=TextAlignment.Center};
    readonly StackPanel subBar=new StackPanel{Orientation=Orientation.Horizontal};
    readonly Border subHost;
    readonly StackPanel mainBar=new StackPanel{Orientation=Orientation.Horizontal};
    Button undoButton, redoButton;

    // 도구 상태
    string mode="markup";   // markup / erase / background / resize
    string tool="pen";      // select pen highlighter text shape eraser maskErase maskRestore crop
    string shapeKind="arrow";
    Color color=Color.FromRgb(0xE5,0x2B,0x2B);
    double thickness=6, fontSize=48, brush=40;
    EditMark selected, drawing;
    Point dragStart; Point dragA, dragB; double dragFont;
    string dragKind; // move / resize / draw / mask / crop / pan
    Int32Rect cropAtDrag;
    TextBox editingBox; EditMark editingMark; bool editingIsNew;
    bool spaceDown; Point panStart; double panX, panY;
    Point lastBrush;
    readonly ShapeEllipse brushCursor=new ShapeEllipse{Stroke=Brushes.White,StrokeThickness=1.5,Visibility=Visibility.Collapsed};
    readonly ShapeEllipse brushCursorDark=new ShapeEllipse{Stroke=new SolidColorBrush(Color.FromArgb(160,0,0,0)),StrokeThickness=1,Visibility=Visibility.Collapsed};

    // 배경 제거 작업
    int bgJob;
    CancellationTokenSource bgCancel;
    Button bgButton;

    static readonly Color[] Palette={Color.FromRgb(0,0,0),Color.FromRgb(0x6B,0x72,0x80),Color.FromRgb(0x8B,0x45,0x13),Color.FromRgb(0xE5,0x2B,0x2B),Color.FromRgb(0xF9,0x73,0x16),Color.FromRgb(0xF5,0x9E,0x0B),Color.FromRgb(0xFF,0xFF,0xFF),
        Color.FromRgb(0x16,0xA3,0x4A),Color.FromRgb(0x0D,0x94,0x88),Color.FromRgb(0x06,0xB6,0xD4),Color.FromRgb(0x25,0x63,0xEB),Color.FromRgb(0x4F,0x46,0xE5),Color.FromRgb(0x93,0x33,0xEA),Color.FromRgb(0xDB,0x27,0x77)};

    public AttachmentImageEditor(Window ownerWindow,string path,string outputFolder,Action<string> done){
        owner=ownerWindow;finished=done;
        sourcePath=path;outputDir=outputFolder;
        string note;
        var source=LoadOriented(path,out note);
        W=source.PixelWidth;H=source.PixelHeight;
        if(W<1||H<1)throw new InvalidOperationException("사진 크기를 읽지 못했어요.");
        if((long)W*H>40000000L)throw new InvalidOperationException("사진이 너무 커요("+W+"×"+H+"). 4,000만 픽셀 이하만 편집할 수 있어요.");
        basePixels=new byte[W*H*4];source.CopyPixels(basePixels,W*4,0);
        composite=new WriteableBitmap(W,H,96,96,PixelFormats.Bgra32,null);
        crop=new Int32Rect(0,0,W,H);outW=W;outH=H;
        RefreshComposite(new Int32Rect(0,0,W,H));

        Background=new SolidColorBrush(Color.FromArgb(90,238,240,243));Focusable=true;FocusVisualStyle=null;ClipToBounds=true;
        System.Windows.Documents.TextElement.SetFontFamily(this,new FontFamily("Segoe UI Variable Text, Noto Sans KR, Malgun Gothic"));System.Windows.Documents.TextElement.SetFontSize(this,13);
        System.Windows.Documents.TextElement.SetForeground(this,new SolidColorBrush(Color.FromRgb(0x22,0x24,0x27)));
        UseLayoutRounding=true;System.Windows.Automation.AutomationProperties.SetName(this,"사진 편집 — "+IOPath.GetFileName(path));

        // 사진판: 체크무늬(저장 안 됨) → [사진 · 펜 · 도형/글자](저장됨) → 입력층 → 선택 표시(저장 안 됨) → 글자 입력칸
        var stage=new Grid{Width=W,Height=H};
        var checker=new ShapeRect{Fill=Checker()};
        RenderOptions.SetBitmapScalingMode(photo,BitmapScalingMode.HighQuality);
        photo.Source=composite;photo.Width=W;photo.Height=H;
        ink.Width=W;ink.Height=H;markLayer.Width=W;markLayer.Height=H;
        artboard.Width=W;artboard.Height=H;
        artboard.Children.Add(photo);artboard.Children.Add(ink);artboard.Children.Add(markLayer);
        hit.Width=W;hit.Height=H;overlay.Width=W;overlay.Height=H;editLayer.Width=W;editLayer.Height=H;
        stage.Children.Add(checker);stage.Children.Add(artboard);stage.Children.Add(hit);stage.Children.Add(overlay);stage.Children.Add(editLayer);
        overlay.Children.Add(brushCursorDark);overlay.Children.Add(brushCursor);
        zoomHost.LayoutTransform=zoom;zoomHost.Children.Add(stage);zoomHost.Margin=new Thickness(24);
        zoomHost.HorizontalAlignment=HorizontalAlignment.Center;zoomHost.VerticalAlignment=VerticalAlignment.Center;
        scroller.Content=zoomHost;

        // 위쪽: 왼쪽에 파일 이름, 오른쪽에 확대·실행 취소·적용·닫기 (떠 있는 흰 알약)
        var apply=TextButton("적용",true);apply.Click+=(s,e)=>Apply();apply.ToolTip="편집한 사진으로 첨부를 바꿔요 (Ctrl+Enter). 메시지는 보내지 않아요.";
        undoButton=IconButton("\uE7A7","실행 취소 (Ctrl+Z)",false);undoButton.Click+=(s,e)=>Undo();
        redoButton=IconButton("\uE7A6","다시 실행 (Ctrl+Y)",false);redoButton.Click+=(s,e)=>Redo();
        var zoomOut=IconButton("\uE71F","축소 (Ctrl+휠)",false);zoomOut.Click+=(s,e)=>SetZoom(zoom.ScaleX/1.25);
        var zoomIn=IconButton("\uE8A3","확대 (Ctrl+휠)",false);zoomIn.Click+=(s,e)=>SetZoom(zoom.ScaleX*1.25);
        var fit=TextButton("맞춤",false);fit.Click+=(s,e)=>FitZoom();fit.ToolTip="화면에 맞춤";fit.BorderThickness=new Thickness(0);
        var closeButton=IconButton("\uE711","닫기 (Esc) — 편집 취소",false);closeButton.Click+=(s,e)=>RequestClose();
        var right=new StackPanel{Orientation=Orientation.Horizontal};
        foreach(var b in new UIElement[]{zoomOut,zoomLabel,zoomIn,fit,new Border{Width=1,Height=18,Background=new SolidColorBrush(Color.FromRgb(0xE3,0xE6,0xEA)),Margin=new Thickness(4,0,4,0)},undoButton,redoButton,new Border{Width=6},apply,closeButton})right.Children.Add(b);
        var rightPill=FloatPill(right);rightPill.HorizontalAlignment=HorizontalAlignment.Right;
        var name=new TextBlock{Text=IOPath.GetFileName(path)+"   "+W+"×"+H,FontWeight=FontWeights.SemiBold,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,0,6,0),TextTrimming=TextTrimming.CharacterEllipsis,MaxWidth=360};
        var namePill=FloatPill(name);namePill.HorizontalAlignment=HorizontalAlignment.Left;namePill.Padding=new Thickness(10,7,10,7);
        var topBar=new Grid{VerticalAlignment=VerticalAlignment.Top,Margin=new Thickness(16,12,16,0)};
        topBar.Children.Add(namePill);topBar.Children.Add(rightPill);

        // 아래쪽: 도구별 막대 + 큰 기능 막대 (ChatGPT처럼 어두운 알약 모양)
        subHost=Pill(subBar);subHost.Margin=new Thickness(0,0,0,8);
        var mainHost=Pill(mainBar);
        var bottom=new StackPanel{HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Bottom,Margin=new Thickness(0,0,0,18)};
        bottom.Children.Add(subHost);bottom.Children.Add(mainHost);
        var infoBar=new Border{Background=new SolidColorBrush(Color.FromArgb(235,255,255,255)),CornerRadius=new CornerRadius(8),Padding=new Thickness(10,5,10,5),HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Top,Margin=new Thickness(0,64,0,0),Child=info,MaxWidth=640,IsHitTestVisible=false};

        Children.Add(scroller);Children.Add(bottom);Children.Add(infoBar);Children.Add(topBar);

        BuildMainBar();
        WireInput();
        ink.Strokes.StrokesChanged+=InkChanged;
        Snapshot();
        SetMode("markup");
        info.Text=note??"펜·텍스트·도형으로 표시하거나, 지우기·배경 제거·크기 조정을 써 보세요. 원본 파일은 바뀌지 않아요.";
        Loaded+=(s,e)=>Dispatcher.BeginInvoke(new Action(()=>{FitZoom();Keyboard.Focus(this);}),System.Windows.Threading.DispatcherPriority.Loaded);
    }

    // ───────── 불러오기 ─────────
    static BitmapSource LoadOriented(string path,out string note){
        note=null;BitmapFrame frame;
        using(var fs=IOFile.OpenRead(path)){
            var decoder=BitmapDecoder.Create(fs,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
            frame=decoder.Frames[0];
            if(decoder.Frames.Count>1)note="움직이는 그림은 첫 장면만 편집돼요.";
        }
        BitmapSource source=frame;ushort orientation=1;
        try{var md=frame.Metadata as BitmapMetadata;if(md!=null){var v=md.GetQuery("System.Photo.Orientation");if(v is ushort)orientation=(ushort)v;}}catch(Exception){}
        Transform t=null;
        switch(orientation){
            case 2:t=new ScaleTransform(-1,1);break;
            case 3:t=new RotateTransform(180);break;
            case 4:t=new ScaleTransform(1,-1);break;
            case 5:{var g=new TransformGroup();g.Children.Add(new RotateTransform(90));g.Children.Add(new ScaleTransform(-1,1));t=g;break;}
            case 6:t=new RotateTransform(90);break;
            case 7:{var g=new TransformGroup();g.Children.Add(new RotateTransform(270));g.Children.Add(new ScaleTransform(-1,1));t=g;break;}
            case 8:t=new RotateTransform(270);break;
        }
        if(t!=null)source=new TransformedBitmap(source,t);
        var converted=new FormatConvertedBitmap(source,PixelFormats.Bgra32,null,0);converted.Freeze();
        return converted;
    }
    static Brush Checker(){
        var g=new DrawingGroup();
        g.Children.Add(new GeometryDrawing(Brushes.White,null,new RectangleGeometry(new Rect(0,0,16,16))));
        var gray=new SolidColorBrush(Color.FromRgb(0xE2,0xE5,0xE9));
        g.Children.Add(new GeometryDrawing(gray,null,new RectangleGeometry(new Rect(0,0,8,8))));
        g.Children.Add(new GeometryDrawing(gray,null,new RectangleGeometry(new Rect(8,8,8,8))));
        return new DrawingBrush(g){TileMode=TileMode.Tile,Viewport=new Rect(0,0,16,16),ViewportUnits=BrushMappingMode.Absolute};
    }

    // 원본 RGB는 그대로 두고 투명도만 (원본 투명도 × 마스크)로 그립니다.
    void RefreshComposite(Int32Rect r){
        r=ClipRect(r);if(r.Width<=0||r.Height<=0)return;
        var buffer=new byte[r.Width*r.Height*4];
        for(int y=0;y<r.Height;y++){
            int src=((r.Y+y)*W+r.X)*4,dst=y*r.Width*4,m=(r.Y+y)*W+r.X;
            for(int x=0;x<r.Width;x++,src+=4,dst+=4,m++){
                buffer[dst]=basePixels[src];buffer[dst+1]=basePixels[src+1];buffer[dst+2]=basePixels[src+2];
                buffer[dst+3]=mask==null?basePixels[src+3]:(byte)(basePixels[src+3]*mask[m]/255);
            }
        }
        composite.WritePixels(r,buffer,r.Width*4,0);
    }
    Int32Rect ClipRect(Int32Rect r){
        int x0=Math.Max(0,r.X),y0=Math.Max(0,r.Y),x1=Math.Min(W,r.X+r.Width),y1=Math.Min(H,r.Y+r.Height);
        return x1<=x0||y1<=y0?new Int32Rect(0,0,0,0):new Int32Rect(x0,y0,x1-x0,y1-y0);
    }

    // ───────── 화면 부품 ─────────
    static Border Pill(UIElement child){
        return new Border{Background=new SolidColorBrush(Color.FromRgb(0x26,0x28,0x2C)),CornerRadius=new CornerRadius(14),Padding=new Thickness(6,4,6,4),HorizontalAlignment=HorizontalAlignment.Center,Child=child,
            Effect=new System.Windows.Media.Effects.DropShadowEffect{BlurRadius=16,ShadowDepth=3,Opacity=.25}};
    }
    static Border FloatPill(UIElement child){
        return new Border{Background=Brushes.White,CornerRadius=new CornerRadius(18),Padding=new Thickness(4),BorderBrush=new SolidColorBrush(Color.FromRgb(0xE3,0xE6,0xEA)),BorderThickness=new Thickness(1),Child=child,VerticalAlignment=VerticalAlignment.Top,
            Effect=new System.Windows.Media.Effects.DropShadowEffect{BlurRadius=14,ShadowDepth=2,Opacity=.14}};
    }
    static Button TextButton(string text,bool primary){
        var b=new Button{Content=text,Padding=new Thickness(14,6,14,6),Margin=new Thickness(2,0,2,0),Cursor=Cursors.Hand,FontWeight=primary?FontWeights.SemiBold:FontWeights.Normal,
            Background=primary?new SolidColorBrush(Color.FromRgb(0x17,0x1A,0x1E)):Brushes.White,Foreground=primary?Brushes.White:new SolidColorBrush(Color.FromRgb(0x22,0x24,0x27)),
            BorderBrush=new SolidColorBrush(Color.FromRgb(0xD9,0xDD,0xE2)),BorderThickness=new Thickness(primary?0:1)};
        b.Template=RoundTemplate(16);return b;
    }
    static Button IconButton(string glyph,string tip,bool dark){
        var b=new Button{Content=new TextBlock{Text=glyph,FontFamily=new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),FontSize=15},Width=34,Height=32,Margin=new Thickness(1,0,1,0),ToolTip=tip,Cursor=Cursors.Hand,
            Background=Brushes.Transparent,Foreground=dark?Brushes.White:new SolidColorBrush(Color.FromRgb(0x30,0x34,0x38)),BorderThickness=new Thickness(0)};
        b.Template=RoundTemplate(9);System.Windows.Automation.AutomationProperties.SetName(b,tip);return b;
    }
    static ControlTemplate RoundTemplate(double radius){
        var t=new ControlTemplate(typeof(Button));
        var border=new FrameworkElementFactory(typeof(Border),"bd");
        border.SetValue(Border.CornerRadiusProperty,new CornerRadius(radius));
        border.SetBinding(Border.BackgroundProperty,new System.Windows.Data.Binding("Background"){RelativeSource=System.Windows.Data.RelativeSource.TemplatedParent});
        border.SetBinding(Border.BorderBrushProperty,new System.Windows.Data.Binding("BorderBrush"){RelativeSource=System.Windows.Data.RelativeSource.TemplatedParent});
        border.SetBinding(Border.BorderThicknessProperty,new System.Windows.Data.Binding("BorderThickness"){RelativeSource=System.Windows.Data.RelativeSource.TemplatedParent});
        border.SetBinding(Border.PaddingProperty,new System.Windows.Data.Binding("Padding"){RelativeSource=System.Windows.Data.RelativeSource.TemplatedParent});
        var cp=new FrameworkElementFactory(typeof(ContentPresenter));
        cp.SetValue(ContentPresenter.HorizontalAlignmentProperty,HorizontalAlignment.Center);
        cp.SetValue(ContentPresenter.VerticalAlignmentProperty,VerticalAlignment.Center);
        border.AppendChild(cp);t.VisualTree=border;
        var hover=new Trigger{Property=UIElement.IsMouseOverProperty,Value=true};
        hover.Setters.Add(new Setter(UIElement.OpacityProperty,.82));t.Triggers.Add(hover);
        var off=new Trigger{Property=UIElement.IsEnabledProperty,Value=false};
        off.Setters.Add(new Setter(UIElement.OpacityProperty,.35));t.Triggers.Add(off);
        return t;
    }
    Button DarkButton(string glyph,string label,string tip,Action click,bool active){
        var row=new StackPanel{Orientation=Orientation.Horizontal};
        if(glyph!=null){bool icon=glyph.Length>0&&glyph[0]>='\uE000'&&glyph[0]<='\uF8FF';
            row.Children.Add(new TextBlock{Text=glyph,FontFamily=icon?new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"):new FontFamily("Segoe UI Symbol, Segoe UI"),FontSize=icon?15:16,VerticalAlignment=VerticalAlignment.Center});}
        if(label!=null)row.Children.Add(new TextBlock{Text=label,Margin=new Thickness(glyph!=null?6:0,0,0,0),VerticalAlignment=VerticalAlignment.Center,FontSize=13});
        var b=new Button{Content=row,Padding=new Thickness(label!=null?10:8,6,label!=null?10:8,6),MinWidth=34,Height=34,Margin=new Thickness(1,0,1,0),ToolTip=tip,Cursor=Cursors.Hand,
            Foreground=Brushes.White,Background=active?new SolidColorBrush(Color.FromRgb(0x4A,0x4E,0x55)):Brushes.Transparent,BorderThickness=new Thickness(0),Focusable=false};
        b.Template=RoundTemplate(9);System.Windows.Automation.AutomationProperties.SetName(b,tip??label);
        b.Click+=(s,e)=>click();return b;
    }
    Border Divider(){return new Border{Width=1,Height=20,Background=new SolidColorBrush(Color.FromRgb(0x50,0x54,0x5B)),Margin=new Thickness(6,0,6,0),VerticalAlignment=VerticalAlignment.Center};}
    Popup PopupAbove(UIElement target,UIElement child){
        var border=new Border{Background=Brushes.White,CornerRadius=new CornerRadius(12),Padding=new Thickness(8),Margin=new Thickness(8),BorderBrush=new SolidColorBrush(Color.FromRgb(0xE3,0xE6,0xEA)),BorderThickness=new Thickness(1),Child=child,
            Effect=new System.Windows.Media.Effects.DropShadowEffect{BlurRadius=14,ShadowDepth=3,Opacity=.18}};
        var p=new Popup{PlacementTarget=target,Placement=PlacementMode.Top,StaysOpen=false,AllowsTransparency=true,Child=border,PopupAnimation=PopupAnimation.Fade};
        p.Closed+=(s,e)=>Dispatcher.BeginInvoke(new Action(BuildSubBar));
        p.IsOpen=true;return p;
    }

    void BuildMainBar(){
        mainBar.Children.Clear();
        mainBar.Children.Add(DarkButton("","마크업","펜·텍스트·도형으로 표시하기",()=>SetMode("markup"),mode=="markup"));
        bgButton=DarkButton("","배경 제거","배경을 투명하게 (이 컴퓨터에서 처리)",()=>SetMode("background"),mode=="background");
        mainBar.Children.Add(bgButton);
        mainBar.Children.Add(DarkButton("","지우기","칠한 부분을 투명하게 / 복원",()=>SetMode("erase"),mode=="erase"));
        mainBar.Children.Add(DarkButton("","크기 조정","비율로 자르기 · 픽셀 크기",()=>SetMode("resize"),mode=="resize"));
    }

    void SetMode(string next){
        CommitText();
        if(mode=="resize"&&next!="resize")overlayCropVisible=false;
        mode=next;BuildMainBar();
        if(next=="markup"&&!new[]{"select","pen","highlighter","text","shape","eraser"}.Contains(tool))tool="pen";
        if(next=="erase"||next=="background"){if(tool!="maskRestore")tool="maskErase";}
        if(next=="resize"){tool="crop";overlayCropVisible=true;}
        if(next=="background"&&bgCancel==null&&!backgroundDone)StartBackgroundRemoval(true);
        BuildSubBar();ApplyTool();
    }
    bool overlayCropVisible, backgroundDone;

    void BuildSubBar(){
        subBar.Children.Clear();
        if(mode=="markup"){
            subBar.Children.Add(DarkButton("",null,"선택·이동 (글자는 두 번 눌러 고치기, Delete로 지우기)",()=>SetTool("select"),tool=="select"));
            subBar.Children.Add(DarkButton("",null,"펜",()=>SetTool("pen"),tool=="pen"));
            subBar.Children.Add(DarkButton("",null,"형광펜",()=>SetTool("highlighter"),tool=="highlighter"));
            subBar.Children.Add(DarkButton("",null,"텍스트 (사진을 눌러 입력)",()=>SetTool("text"),tool=="text"));
            Button shapes=null;shapes=DarkButton(ShapeGlyph(shapeKind),null,"도형",()=>{CommitText();selected=null;ShowSelection();tool="shape";ApplyTool();ShowShapes(shapes);},tool=="shape");
            subBar.Children.Add(shapes);
            Button colorButton=null;
            colorButton=new Button{Width=34,Height=34,Margin=new Thickness(1,0,1,0),Background=Brushes.Transparent,BorderThickness=new Thickness(0),Cursor=Cursors.Hand,ToolTip="색",Focusable=false,
                Content=new ShapeEllipse{Width=20,Height=20,Fill=new SolidColorBrush(color),Stroke=Brushes.White,StrokeThickness=1.5}};
            colorButton.Template=RoundTemplate(9);colorButton.Click+=(s,e)=>ShowColors(colorButton);
            subBar.Children.Add(colorButton);
            bool text=tool=="text"||(tool=="select"&&selected!=null&&selected.Kind=="text");
            subBar.Children.Add(SizeSlider(text?"글자 크기":"굵기",text?12:1,text?160:40,text?fontSize:thickness,v=>{
                if(text)fontSize=v;else thickness=v;
                if(selected!=null){if(selected.Kind=="text")selected.FontSize=fontSize;else selected.Width=thickness;RenderMarks();ShowSelection();}
                if(editingBox!=null)editingBox.FontSize=fontSize;
                ApplyInkAttributes();},()=>{if(selected!=null)Snapshot();}));
            subBar.Children.Add(DarkButton("",null,"지우개 (그린 선·도형·글자 지우기, 사진은 그대로)",()=>SetTool("eraser"),tool=="eraser"));
            if(selected!=null){subBar.Children.Add(Divider());subBar.Children.Add(DarkButton("",null,"선택한 것 지우기 (Delete)",DeleteSelected,false));}
        }else if(mode=="erase"||mode=="background"){
            if(mode=="background"){
                if(bgCancel!=null){
                    subBar.Children.Add(new TextBlock{Text="배경 분리 중…",Foreground=Brushes.White,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(8,0,8,0)});
                    subBar.Children.Add(DarkButton(null,"중지","배경 제거 중지",()=>{if(bgCancel!=null)bgCancel.Cancel();},false));
                    return;
                }
                subBar.Children.Add(DarkButton("",null,backgroundDone?"배경 다시 분리":"배경 분리 시작",()=>StartBackgroundRemoval(true),false));
                subBar.Children.Add(Divider());
            }
            subBar.Children.Add(DarkButton("",mode=="background"?"더 지우기":"지우기","칠한 부분을 투명하게",()=>SetTool("maskErase"),tool=="maskErase"));
            subBar.Children.Add(DarkButton("","복원","칠한 부분을 원래대로",()=>SetTool("maskRestore"),tool=="maskRestore"));
            subBar.Children.Add(SizeSlider("브러시 크기",4,300,brush,v=>{brush=v;},null));
        }else if(mode=="resize"){
            var presets=new[]{new object[]{"원본",0d},new object[]{"정사각형 1:1",1d},new object[]{"세로형 3:4",3d/4},new object[]{"스토리 9:16",9d/16},new object[]{"가로형 4:3",4d/3},new object[]{"와이드 16:9",16d/9}};
            foreach(var p in presets){var ratio=(double)p[1];string label=(string)p[0];subBar.Children.Add(DarkButton(null,label,label+(ratio>0?" 비율로 자르기 (사진에서 끌어서 위치 조정)":" 비율로 되돌리기"),()=>CropRatio(ratio),false));}
            subBar.Children.Add(Divider());
            subBar.Children.Add(DarkButton("","픽셀 크기","저장할 가로·세로 픽셀 정하기",PixelSizeDialog,false));
        }
    }
    static string ShapeGlyph(string kind){
        switch(kind){case "line":return "╱";case "arrow":return "↗";case "rect":return "□";case "ellipse":return "○";case "triangle":return "△";case "diamond":return "◇";case "star":return "☆";default:return "♡";}
    }
    FrameworkElement SizeSlider(string label,double min,double max,double value,Action<double> changed,Action done){
        var panel=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(6,0,6,0),VerticalAlignment=VerticalAlignment.Center};
        var valueText=new TextBlock{Text=label+" "+Math.Round(value),Foreground=new SolidColorBrush(Color.FromRgb(0xC9,0xCD,0xD2)),FontSize=12,Width=82,VerticalAlignment=VerticalAlignment.Center};
        var slider=new Slider{Minimum=min,Maximum=max,Value=value,Width=110,VerticalAlignment=VerticalAlignment.Center,IsMoveToPointEnabled=true,Focusable=false};
        slider.ValueChanged+=(s,e)=>{valueText.Text=label+" "+Math.Round(slider.Value);changed(slider.Value);};
        if(done!=null)slider.PreviewMouseLeftButtonUp+=(s,e)=>done();
        panel.Children.Add(valueText);panel.Children.Add(slider);return panel;
    }
    void ShowShapes(Button target){
        var grid=new UniformGrid{Columns=4};
        foreach(var k in new[]{"line","arrow","rect","ellipse","triangle","diamond","star","heart"}){
            string kind=k;
            var b=new Button{Content=new TextBlock{Text=ShapeGlyph(kind),FontSize=17},Width=36,Height=34,Margin=new Thickness(2),Focusable=false,Background=kind==shapeKind?new SolidColorBrush(Color.FromRgb(0xEE,0xF0,0xF3)):Brushes.Transparent,BorderThickness=new Thickness(0),Cursor=Cursors.Hand,ToolTip=ShapeName(kind)};
            b.Template=RoundTemplate(8);grid.Children.Add(b);
            b.Click+=(s,e)=>{shapeKind=kind;tool="shape";var popup=FindPopup(b);if(popup!=null)popup.IsOpen=false;BuildSubBar();ApplyTool();};
        }
        PopupAbove(target,grid);
    }
    static string ShapeName(string k){switch(k){case "line":return "선";case "arrow":return "화살표";case "rect":return "사각형";case "ellipse":return "원";case "triangle":return "삼각형";case "diamond":return "마름모";case "star":return "별";default:return "하트";}}
    static Popup FindPopup(DependencyObject d){
        while(d!=null){var p=d as Popup;if(p!=null)return p;var next=LogicalTreeHelper.GetParent(d);if(next==null)next=VisualTreeHelper.GetParent(d);d=next;}
        return null;
    }
    void ShowColors(Button target){
        var grid=new UniformGrid{Columns=7};
        foreach(var c in Palette){
            var pick=c;
            var b=new Button{Width=30,Height=30,Margin=new Thickness(2),Background=Brushes.Transparent,BorderThickness=new Thickness(0),Cursor=Cursors.Hand,Focusable=false,
                Content=new ShapeEllipse{Width=22,Height=22,Fill=new SolidColorBrush(pick),Stroke=pick==color?new SolidColorBrush(Color.FromRgb(0x25,0x63,0xEB)):new SolidColorBrush(Color.FromRgb(0xD0,0xD4,0xD9)),StrokeThickness=pick==color?2.5:1}};
            b.Template=RoundTemplate(15);grid.Children.Add(b);
            b.Click+=(s,e)=>{
                color=pick;var popup=FindPopup(b);if(popup!=null)popup.IsOpen=false;
                if(selected!=null){selected.Color=color;RenderMarks();Snapshot();}
                if(editingBox!=null)editingBox.Foreground=new SolidColorBrush(color);
                ApplyInkAttributes();
            };
        }
        PopupAbove(target,grid);
    }

    void SetTool(string next){
        CommitText();
        if(next!="select"){selected=null;ShowSelection();}
        tool=next;BuildSubBar();ApplyTool();
    }
    void ApplyTool(){
        bool inkTool=mode=="markup"&&(tool=="pen"||tool=="highlighter"||tool=="eraser");
        ink.IsHitTestVisible=inkTool;hit.IsHitTestVisible=!inkTool;
        ink.EditingMode=!inkTool?InkCanvasEditingMode.None:tool=="eraser"?InkCanvasEditingMode.EraseByPoint:InkCanvasEditingMode.Ink;
        if(tool=="eraser")ink.EraserShape=new EllipseStylusShape(Math.Max(10,thickness*3),Math.Max(10,thickness*3));
        ApplyInkAttributes();
        bool maskTool=tool=="maskErase"||tool=="maskRestore";
        hit.Cursor=tool=="text"?Cursors.IBeam:tool=="select"?Cursors.Arrow:maskTool?Cursors.None:tool=="crop"?Cursors.SizeAll:Cursors.Cross;
        if(!maskTool){brushCursor.Visibility=Visibility.Collapsed;brushCursorDark.Visibility=Visibility.Collapsed;}
        DrawCrop();
        if(mode=="erase")info.Text=tool=="maskErase"?"사진에서 지울 부분을 칠하세요. 투명해져요(체크무늬). 복원 브러시로 되살릴 수 있어요.":"되살릴 부분을 칠하세요.";
        else if(mode=="resize")info.Text="비율을 고르면 가운데를 기준으로 잘라요. 사진 위에서 끌어 자를 위치를 옮기세요. 저장 크기: "+outW+"×"+outH;
        else if(mode=="markup"&&tool=="text")info.Text="사진을 눌러 글자를 입력하세요. Enter는 줄바꿈, 바깥을 누르면 완료돼요.";
        else if(mode=="markup"&&tool=="select")info.Text="표시를 눌러 고르고 끌어서 옮기세요. 오른쪽 아래 점을 끌면 크기가 바뀌어요.";
    }
    void ApplyInkAttributes(){
        var da=new DrawingAttributes{Color=color,FitToCurve=true,IgnorePressure=true};
        if(tool=="highlighter"){da.IsHighlighter=true;da.StylusTip=StylusTip.Rectangle;da.Width=Math.Max(6,thickness*1.2);da.Height=Math.Max(16,thickness*4);}
        else{da.StylusTip=StylusTip.Ellipse;da.Width=da.Height=thickness;}
        ink.DefaultDrawingAttributes=da;
        if(tool=="eraser")ink.EraserShape=new EllipseStylusShape(Math.Max(10,thickness*3),Math.Max(10,thickness*3));
    }

    // ───────── 입력 ─────────
    void WireInput(){
        hit.MouseLeftButtonDown+=HitDown;hit.MouseMove+=HitMove;hit.MouseLeftButtonUp+=HitUp;
        hit.MouseLeave+=(s,e)=>{brushCursor.Visibility=Visibility.Collapsed;brushCursorDark.Visibility=Visibility.Collapsed;};
        ink.PreviewMouseLeftButtonDown+=(s,e)=>{
            if(tool!="eraser")return;
            var m=MarkAt(e.GetPosition(ink));
            if(m!=null){marks.Remove(m);RenderMarks();Snapshot();}
        };
        // 펜 획은 손을 뗀 '뒤에' 모음에 들어가므로, 한 박자 늦게 확인해 한 획 = 한 번의 실행 취소로 기록합니다.
        ink.StrokeCollected+=(s,e)=>{if(inkDirty)Snapshot();};
        ink.PreviewMouseLeftButtonUp+=(s,e)=>Dispatcher.BeginInvoke(new Action(()=>{if(inkDirty)Snapshot();}),System.Windows.Threading.DispatcherPriority.Background);
        ink.PreviewStylusUp+=(s,e)=>Dispatcher.BeginInvoke(new Action(()=>{if(inkDirty)Snapshot();}),System.Windows.Threading.DispatcherPriority.Background);
        // Space+끌기로 이동, Ctrl+휠로 확대
        scroller.PreviewMouseLeftButtonDown+=(s,e)=>{
            if(!spaceDown)return;
            dragKind="pan";panStart=e.GetPosition(scroller);panX=scroller.HorizontalOffset;panY=scroller.VerticalOffset;scroller.CaptureMouse();e.Handled=true;
        };
        scroller.PreviewMouseMove+=(s,e)=>{
            if(dragKind!="pan")return;var p=e.GetPosition(scroller);
            scroller.ScrollToHorizontalOffset(panX-(p.X-panStart.X));scroller.ScrollToVerticalOffset(panY-(p.Y-panStart.Y));e.Handled=true;
        };
        scroller.PreviewMouseLeftButtonUp+=(s,e)=>{if(dragKind=="pan"){dragKind=null;scroller.ReleaseMouseCapture();e.Handled=true;}};
        scroller.PreviewMouseWheel+=(s,e)=>{if(Keyboard.Modifiers==ModifierKeys.Control){SetZoom(zoom.ScaleX*(e.Delta>0?1.15:1/1.15));e.Handled=true;}};
        PreviewKeyDown+=OnKey;
        PreviewKeyUp+=(s,e)=>{if(e.Key==Key.Space&&spaceDown){spaceDown=false;scroller.Cursor=null;}};
    }
    void OnKey(object s,KeyEventArgs e){
        bool typing=Keyboard.FocusedElement is TextBox;
        var mods=Keyboard.Modifiers;
        if(e.Key==Key.Enter&&mods==ModifierKeys.Control){CommitText();Apply();e.Handled=true;return;}
        if(typing){
            if(e.Key==Key.Escape){CommitText(!editingIsNew||(editingBox!=null&&editingBox.Text.Length>0));e.Handled=true;}
            return; // 글자 입력 중의 Ctrl+Z·Delete·Space·한글 조합은 입력칸이 처리합니다.
        }
        if(mods==ModifierKeys.Control&&e.Key==Key.Z){Undo();e.Handled=true;}
        else if(mods==ModifierKeys.Control&&e.Key==Key.Y||mods==(ModifierKeys.Control|ModifierKeys.Shift)&&e.Key==Key.Z){Redo();e.Handled=true;}
        else if((e.Key==Key.Delete||e.Key==Key.Back)&&selected!=null){DeleteSelected();e.Handled=true;}
        else if(e.Key==Key.Space&&!e.IsRepeat){spaceDown=true;scroller.Cursor=Cursors.Hand;e.Handled=true;}
        else if(e.Key==Key.Space){e.Handled=true;}
        else if(e.Key==Key.Escape){if(selected!=null){selected=null;ShowSelection();BuildSubBar();}else RequestClose();e.Handled=true;}
    }

    void HitDown(object s,MouseButtonEventArgs e){
        var p=e.GetPosition(hit);dragStart=p;
        if(editingBox!=null){CommitText();if(tool=="text")return;}
        if(tool=="select"){
            if(selected!=null&&HandleRect(selected).Contains(p)){dragKind="resize";dragA=selected.A;dragB=selected.B;dragFont=selected.FontSize;}
            else{
                selected=MarkAt(p);ShowSelection();BuildSubBar();
                if(selected!=null){
                    if(e.ClickCount==2&&selected.Kind=="text"){StartText(selected,false);return;}
                    dragKind="move";dragA=selected.A;dragB=selected.B;
                }
            }
        }else if(tool=="text"){
            var existing=MarkAt(p);
            if(existing!=null&&existing.Kind=="text")StartText(existing,false);
            else StartText(new EditMark{Kind="text",A=p,B=p,Color=color,FontSize=fontSize},true);
            e.Handled=true;return;
        }else if(tool=="shape"){
            drawing=new EditMark{Kind=shapeKind,A=p,B=p,Color=color,Width=thickness};marks.Add(drawing);dragKind="draw";
        }else if(tool=="maskErase"||tool=="maskRestore"){
            mask=mask==null?Filled(W*H):(byte[])mask.Clone(); // 쓰기 시 복사: 실행 취소 기록의 이전 마스크를 지키기 위해
            dragKind="mask";lastBrush=p;Paint(p,p);
        }else if(tool=="crop"){
            if(crop.Width==W&&crop.Height==H)return;
            dragKind="crop";cropAtDrag=crop;
        }else return;
        if(dragKind!=null)hit.CaptureMouse();
        e.Handled=true;
    }
    void HitMove(object s,MouseEventArgs e){
        var p=e.GetPosition(hit);
        if(tool=="maskErase"||tool=="maskRestore"){
            foreach(var c in new[]{brushCursor,brushCursorDark}){
                c.Width=c.Height=brush+(c==brushCursorDark?2:0);Canvas.SetLeft(c,p.X-c.Width/2);Canvas.SetTop(c,p.Y-c.Height/2);c.Visibility=Visibility.Visible;
                c.StrokeThickness=(c==brushCursor?1.5:1)/Math.Max(.05,zoom.ScaleX);
            }
        }
        if(dragKind==null||e.LeftButton!=MouseButtonState.Pressed)return;
        Vector d=p-dragStart;
        if(dragKind=="move"&&selected!=null){selected.A=dragA+d;selected.B=dragB+d;RenderMarks();ShowSelection();}
        else if(dragKind=="resize"&&selected!=null){
            if(selected.Kind=="text"){
                double h0=Math.Max(1,dragB.Y-dragA.Y),h1=Math.Max(8,h0+d.Y);
                selected.FontSize=Math.Max(6,Math.Min(600,dragFont*h1/h0));RenderMarks();
            }else{selected.B=dragB+d;RenderMarks();}
            ShowSelection();
        }
        else if(dragKind=="draw"&&drawing!=null){
            drawing.B=p;
            if(Keyboard.Modifiers==ModifierKeys.Shift&&drawing.Kind!="line"&&drawing.Kind!="arrow"){double side=Math.Max(Math.Abs(p.X-drawing.A.X),Math.Abs(p.Y-drawing.A.Y));drawing.B=new Point(drawing.A.X+Math.Sign(p.X-drawing.A.X)*side,drawing.A.Y+Math.Sign(p.Y-drawing.A.Y)*side);}
            RenderMarks();
        }
        else if(dragKind=="mask"){Paint(lastBrush,p);lastBrush=p;}
        else if(dragKind=="crop"){
            int x=(int)Math.Round(cropAtDrag.X+d.X),y=(int)Math.Round(cropAtDrag.Y+d.Y);
            crop=new Int32Rect(Math.Max(0,Math.Min(W-cropAtDrag.Width,x)),Math.Max(0,Math.Min(H-cropAtDrag.Height,y)),cropAtDrag.Width,cropAtDrag.Height);DrawCrop();
        }
    }
    void HitUp(object s,MouseButtonEventArgs e){
        if(hit.IsMouseCaptured)hit.ReleaseMouseCapture();
        if(dragKind==null)return;
        string kind=dragKind;dragKind=null;
        if(kind=="draw"&&drawing!=null){
            if((drawing.B-drawing.A).Length<4){marks.Remove(drawing);RenderMarks();}
            else{Normalize(drawing);RenderMarks();Snapshot();}
            drawing=null;
        }else if(kind=="move"||kind=="resize"){
            if(selected!=null&&(selected.A!=dragA||selected.B!=dragB||selected.FontSize!=dragFont&&kind=="resize")){if(selected.Kind!="line"&&selected.Kind!="arrow")Normalize(selected);RenderMarks();ShowSelection();Snapshot();}
        }else if(kind=="mask"){Snapshot();}
        else if(kind=="crop"){if(!crop.Equals(cropAtDrag))Snapshot();}
    }
    static void Normalize(EditMark m){
        if(m.Kind=="line"||m.Kind=="arrow"||m.Kind=="text")return;
        var r=new Rect(m.A,m.B);m.A=r.TopLeft;m.B=r.BottomRight;
    }
    static byte[] Filled(int n){var a=new byte[n];for(int i=0;i<n;i++)a[i]=255;return a;}

    // 지우기/복원 브러시: 두 점 사이를 촘촘히 칠하고, 바뀐 부분만 다시 그립니다. 가장자리는 1.5px 부드럽게.
    void Paint(Point from,Point to){
        double r=brush/2;bool erase=tool=="maskErase";
        double dist=(to-from).Length;int steps=Math.Max(1,(int)Math.Ceiling(dist/Math.Max(1,r/3)));
        int minX=int.MaxValue,minY=int.MaxValue,maxX=int.MinValue,maxY=int.MinValue;
        for(int i=0;i<=steps;i++){
            var c=from+(to-from)*((double)i/steps);
            int x0=Math.Max(0,(int)Math.Floor(c.X-r-1)),x1=Math.Min(W-1,(int)Math.Ceiling(c.X+r+1));
            int y0=Math.Max(0,(int)Math.Floor(c.Y-r-1)),y1=Math.Min(H-1,(int)Math.Ceiling(c.Y+r+1));
            for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){
                double dx=x+.5-c.X,dy=y+.5-c.Y,dd=Math.Sqrt(dx*dx+dy*dy);
                double strength=dd<=r-1.5?1:dd>=r?0:(r-dd)/1.5;
                if(strength<=0)continue;
                int idx=y*W+x;
                if(erase)mask[idx]=(byte)Math.Min(mask[idx],Math.Round(255*(1-strength)));
                else mask[idx]=(byte)Math.Max(mask[idx],Math.Round(255*strength));
            }
            minX=Math.Min(minX,x0);minY=Math.Min(minY,y0);maxX=Math.Max(maxX,x1);maxY=Math.Max(maxY,y1);
        }
        if(maxX>=minX&&maxY>=minY)RefreshComposite(new Int32Rect(minX,minY,maxX-minX+1,maxY-minY+1));
    }

    // ───────── 도형·글자 ─────────
    EditMark MarkAt(Point p){
        for(int i=marks.Count-1;i>=0;i--){
            var m=marks[i];
            if(m.Kind=="line"||m.Kind=="arrow"){if(ShapeGeometry(m).StrokeContains(new Pen(Brushes.Black,Math.Max(14,m.Width+10)),p))return m;}
            else{var b=MarkBounds(m);b.Inflate(6,6);if(b.Contains(p))return m;}
        }
        return null;
    }
    Rect MarkBounds(EditMark m){
        if(m.Kind!="text")return m.Bounds;
        var tb=TextOf(m);tb.Measure(new Size(double.PositiveInfinity,double.PositiveInfinity));
        return new Rect(m.A,tb.DesiredSize);
    }
    TextBlock TextOf(EditMark m){
        return new TextBlock{Text=m.Text,FontSize=m.FontSize,Foreground=new SolidColorBrush(m.Color),FontFamily=new FontFamily("Malgun Gothic, Noto Sans KR, Segoe UI"),FontWeight=FontWeights.SemiBold,LineHeight=m.FontSize*1.25,LineStackingStrategy=LineStackingStrategy.BlockLineHeight};
    }
    static Geometry Polygon(params Point[] pts){
        var g=new StreamGeometry();
        using(var c=g.Open()){c.BeginFigure(pts[0],false,true);c.PolyLineTo(pts.Skip(1).ToList(),true,true);}
        g.Freeze();return g;
    }
    static Geometry ShapeGeometry(EditMark m){
        var r=new Rect(m.A,m.B);double x=r.X,y=r.Y,w=r.Width,h=r.Height,cx=x+w/2;
        switch(m.Kind){
            case "line":return new LineGeometry(m.A,m.B);
            case "arrow":{
                Vector d=m.B-m.A;double len=d.Length;if(len<1)return new LineGeometry(m.A,m.B);
                d/=len;double head=Math.Min(len*.6,Math.Max(14,m.Width*4));var n=new Vector(-d.Y,d.X);
                var g=new StreamGeometry();
                using(var c=g.Open()){
                    c.BeginFigure(m.A,false,false);c.LineTo(m.B,true,true);
                    c.BeginFigure(m.B-d*head+n*head*.55,false,false);c.LineTo(m.B,true,true);c.LineTo(m.B-d*head-n*head*.55,true,true);
                }
                g.Freeze();return g;
            }
            case "rect":return new RectangleGeometry(r);
            case "ellipse":return new EllipseGeometry(r);
            case "triangle":return Polygon(new Point(cx,y),new Point(x+w,y+h),new Point(x,y+h));
            case "diamond":return Polygon(new Point(cx,y),new Point(x+w,y+h/2),new Point(cx,y+h),new Point(x,y+h/2));
            case "star":{
                var pts=new Point[10];
                for(int i=0;i<10;i++){double a=-Math.PI/2+i*Math.PI/5,k=i%2==0?1:.42;pts[i]=new Point(cx+Math.Cos(a)*w/2*k,y+h/2+Math.Sin(a)*h/2*k);}
                return Polygon(pts);
            }
            default:{
                var g=new StreamGeometry();
                using(var c=g.Open()){
                    c.BeginFigure(new Point(cx,y+h),false,true);
                    c.BezierTo(new Point(x-w*.05,y+h*.55),new Point(x+w*.02,y-h*.08),new Point(cx,y+h*.27),true,true);
                    c.BezierTo(new Point(x+w*.98,y-h*.08),new Point(x+w*1.05,y+h*.55),new Point(cx,y+h),true,true);
                }
                g.Freeze();return g;
            }
        }
    }
    void RenderMarks(){
        markLayer.Children.Clear();
        foreach(var m in marks){
            if(m.Kind=="text"){
                if(m==editingMark)continue;
                var tb=TextOf(m);Canvas.SetLeft(tb,m.A.X);Canvas.SetTop(tb,m.A.Y);markLayer.Children.Add(tb);
            }else{
                markLayer.Children.Add(new ShapePath{Data=ShapeGeometry(m),Stroke=new SolidColorBrush(m.Color),StrokeThickness=m.Width,StrokeLineJoin=PenLineJoin.Round,StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round});
            }
        }
    }
    Rect HandleRect(EditMark m){
        double s=12/Math.Max(.05,zoom.ScaleX);
        Point corner=m.Kind=="line"||m.Kind=="arrow"?m.B:MarkBounds(m).BottomRight;
        return new Rect(corner.X-s,corner.Y-s,s*2,s*2);
    }
    readonly List<UIElement> selectionVisuals=new List<UIElement>();
    void ShowSelection(){
        foreach(var v in selectionVisuals)overlay.Children.Remove(v);selectionVisuals.Clear();
        if(selected==null||!marks.Contains(selected))return;
        double px=1/Math.Max(.05,zoom.ScaleX);
        var b=MarkBounds(selected);b.Inflate(6*px,6*px);
        var box=new ShapeRect{Width=Math.Max(1,b.Width),Height=Math.Max(1,b.Height),Stroke=new SolidColorBrush(Color.FromRgb(0x25,0x63,0xEB)),StrokeThickness=1.5*px,StrokeDashArray=new DoubleCollection{4,3}};
        Canvas.SetLeft(box,b.X);Canvas.SetTop(box,b.Y);
        var hr=HandleRect(selected);var handle=new ShapeEllipse{Width=hr.Width*.7,Height=hr.Height*.7,Fill=Brushes.White,Stroke=new SolidColorBrush(Color.FromRgb(0x25,0x63,0xEB)),StrokeThickness=2*px};
        Canvas.SetLeft(handle,hr.X+hr.Width*.15);Canvas.SetTop(handle,hr.Y+hr.Height*.15);
        selectionVisuals.Add(box);selectionVisuals.Add(handle);overlay.Children.Add(box);overlay.Children.Add(handle);
    }
    void DeleteSelected(){if(selected==null)return;marks.Remove(selected);selected=null;RenderMarks();ShowSelection();Snapshot();BuildSubBar();}

    // 글자는 진짜 입력칸(TextBox)으로 받아서 한글 조합(IME)이 깨지지 않게 합니다.
    void StartText(EditMark m,bool isNew){
        CommitText();
        editingMark=m;editingIsNew=isNew;
        if(!isNew){color=m.Color;fontSize=m.FontSize;}
        RenderMarks();
        editingBox=new TextBox{Text=m.Text,FontSize=m.FontSize,Foreground=new SolidColorBrush(m.Color),FontFamily=new FontFamily("Malgun Gothic, Noto Sans KR, Segoe UI"),FontWeight=FontWeights.SemiBold,
            AcceptsReturn=true,AcceptsTab=false,MinWidth=Math.Max(40,m.FontSize*2),Background=new SolidColorBrush(Color.FromArgb(70,255,255,255)),
            BorderBrush=new SolidColorBrush(Color.FromRgb(0x25,0x63,0xEB)),BorderThickness=new Thickness(1.5/Math.Max(.05,zoom.ScaleX)),Padding=new Thickness(0),Margin=new Thickness(0)};
        TextBlock.SetLineHeight(editingBox,m.FontSize*1.25);TextBlock.SetLineStackingStrategy(editingBox,LineStackingStrategy.BlockLineHeight);
        Canvas.SetLeft(editingBox,m.A.X-2);Canvas.SetTop(editingBox,m.A.Y-1);
        editLayer.Children.Add(editingBox);
        var box=editingBox;
        box.LostKeyboardFocus+=(s,e)=>{if(editingBox==box)Dispatcher.BeginInvoke(new Action(()=>{if(editingBox==box)CommitText();}));};
        box.Loaded+=(s,e)=>{box.Focus();box.CaretIndex=box.Text.Length;};
        BuildSubBar();
    }
    void CommitText(){CommitText(true);}
    void CommitText(bool keep){
        if(editingBox==null)return;
        var box=editingBox;var m=editingMark;editingBox=null;editingMark=null;
        editLayer.Children.Remove(box);
        string text=box.Text.TrimEnd();
        bool changed;
        if(!keep||text.Length==0){changed=!editingIsNew&&marks.Remove(m);}
        else{
            changed=editingIsNew||m.Text!=text||m.FontSize!=box.FontSize;
            m.Text=text;m.FontSize=box.FontSize;var c=box.Foreground as SolidColorBrush;if(c!=null)m.Color=c.Color;
            if(editingIsNew)marks.Add(m);
            var size=MarkBounds(m);m.B=size.BottomRight;
        }
        RenderMarks();if(changed)Snapshot();
        Keyboard.Focus(this);
    }

    // ───────── 크기 조정 ─────────
    void CropRatio(double ratio){
        if(ratio<=0)crop=new Int32Rect(0,0,W,H);
        else{
            int cw=W,ch=(int)Math.Round(W/ratio);
            if(ch>H){ch=H;cw=(int)Math.Round(H*ratio);}
            cw=Math.Max(1,Math.Min(W,cw));ch=Math.Max(1,Math.Min(H,ch));
            crop=new Int32Rect((W-cw)/2,(H-ch)/2,cw,ch);
        }
        outW=crop.Width;outH=crop.Height;DrawCrop();Snapshot();ApplyTool();
    }
    readonly List<UIElement> cropVisuals=new List<UIElement>();
    void DrawCrop(){
        foreach(var v in cropVisuals)overlay.Children.Remove(v);cropVisuals.Clear();
        bool cropped=crop.Width!=W||crop.Height!=H;
        if(!cropped&&!overlayCropVisible)return;
        var shade=new GeometryGroup{FillRule=FillRule.EvenOdd};
        shade.Children.Add(new RectangleGeometry(new Rect(0,0,W,H)));
        shade.Children.Add(new RectangleGeometry(new Rect(crop.X,crop.Y,crop.Width,crop.Height)));
        var dim=new ShapePath{Data=shade,Fill=new SolidColorBrush(Color.FromArgb((byte)(overlayCropVisible?130:70),0,0,0))};
        double px=1/Math.Max(.05,zoom.ScaleX);
        var edge=new ShapeRect{Width=crop.Width,Height=crop.Height,Stroke=Brushes.White,StrokeThickness=2*px};
        Canvas.SetLeft(edge,crop.X);Canvas.SetTop(edge,crop.Y);
        cropVisuals.Add(dim);cropVisuals.Add(edge);overlay.Children.Insert(0,edge);overlay.Children.Insert(0,dim);
    }
    void PixelSizeDialog(){
        var dlg=new Window{Title="저장할 픽셀 크기",Owner=owner,SizeToContent=SizeToContent.WidthAndHeight,ResizeMode=ResizeMode.NoResize,WindowStartupLocation=WindowStartupLocation.CenterOwner,ShowInTaskbar=false,FontFamily=owner.FontFamily,FontSize=13};
        var panel=new StackPanel{Margin=new Thickness(18)};
        panel.Children.Add(new TextBlock{Text="자른 영역 "+crop.Width+"×"+crop.Height+" 기준. 크게 키워도 화질이 좋아지지는 않아요.",Margin=new Thickness(0,0,0,10),Foreground=Brushes.DimGray,TextWrapping=TextWrapping.Wrap,MaxWidth=320});
        var row=new StackPanel{Orientation=Orientation.Horizontal};
        var wBox=new TextBox{Text=outW.ToString(),Width=80};var hBox=new TextBox{Text=outH.ToString(),Width=80};
        var lockBox=new CheckBox{Content="비율 고정",IsChecked=true,Margin=new Thickness(12,0,0,0),VerticalAlignment=VerticalAlignment.Center};
        row.Children.Add(new TextBlock{Text="가로 ",VerticalAlignment=VerticalAlignment.Center});row.Children.Add(wBox);
        row.Children.Add(new TextBlock{Text="  세로 ",VerticalAlignment=VerticalAlignment.Center});row.Children.Add(hBox);row.Children.Add(lockBox);
        panel.Children.Add(row);
        bool syncing=false;double ratio=(double)crop.Width/crop.Height;
        wBox.TextChanged+=(s,e)=>{int v;if(syncing||lockBox.IsChecked!=true||!int.TryParse(wBox.Text,out v))return;syncing=true;hBox.Text=Math.Max(1,(int)Math.Round(v/ratio)).ToString();syncing=false;};
        hBox.TextChanged+=(s,e)=>{int v;if(syncing||lockBox.IsChecked!=true||!int.TryParse(hBox.Text,out v))return;syncing=true;wBox.Text=Math.Max(1,(int)Math.Round(v*ratio)).ToString();syncing=false;};
        var buttons=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right,Margin=new Thickness(0,14,0,0)};
        var ok=TextButton("확인",true);var no=TextButton("취소",false);ok.IsDefault=true;no.IsCancel=true;
        buttons.Children.Add(no);buttons.Children.Add(ok);panel.Children.Add(buttons);dlg.Content=panel;
        ok.Click+=(s,e)=>{
            int w,h;
            if(!int.TryParse(wBox.Text,out w)||!int.TryParse(hBox.Text,out h)||w<1||h<1||w>8000||h>8000){CardNotice.Show(dlg,"가로·세로는 1~8000 사이 숫자로 적어 주세요.");return;}
            outW=w;outH=h;dlg.DialogResult=true;
        };
        if(dlg.ShowDialog()==true){Snapshot();ApplyTool();info.Text="저장 크기를 "+outW+"×"+outH+"(으)로 정했어요.";}
    }

    // ───────── 배경 제거 (로컬 rembg: photo-cutout.py 재사용) ─────────
    async void StartBackgroundRemoval(bool offline){
        if(bgCancel!=null)return;
        int job=++bgJob;var cancel=new CancellationTokenSource();bgCancel=cancel;
        BuildSubBar();
        string work=IOPath.Combine(IOPath.GetTempPath(),"LocalGemma","edit");System.IO.Directory.CreateDirectory(work);
        string id=Guid.NewGuid().ToString("N");
        string input=IOPath.Combine(work,id+"-in.png"),output=IOPath.Combine(work,id+"-out.png");
        var started=Stopwatch.StartNew();
        var ticker=new System.Windows.Threading.DispatcherTimer{Interval=TimeSpan.FromSeconds(1)};
        ticker.Tick+=(s,e)=>{info.Text="배경을 분리하고 있어요… "+(int)started.Elapsed.TotalSeconds+"초 (이 컴퓨터에서 처리, 사진은 밖으로 나가지 않아요)";};
        ticker.Start();info.Text="배경을 분리하고 있어요…";
        string error=null;byte[] alpha=null;bool cacheMiss=false;
        try{
            // 지금 보이는 방향(EXIF 보정 후) 그대로의 원본 픽셀을 넘겨야 결과 마스크와 좌표가 맞습니다.
            var src=BitmapSource.Create(W,H,96,96,PixelFormats.Bgra32,null,basePixels,W*4);
            using(var fs=IOFile.Create(input)){var enc=new PngBitmapEncoder();enc.Frames.Add(BitmapFrame.Create(src));enc.Save(fs);}
            string stderr=await Task.Run(()=>RunCutout(input,output,offline,cancel.Token));
            if(stderr!=null){cacheMiss=offline&&Regex.IsMatch(stderr,@"PHOTO_CACHE_MISS|offline mode|network connectivity is disabled|no (?:download |interpreter)|not (?:available|found) in the cache",RegexOptions.IgnoreCase);
                var lines=stderr.Trim().Split('\n');error=lines.Length>0?lines[lines.Length-1].Trim():"알 수 없는 오류";}
            else{
                BitmapSource result;
                using(var fs=IOFile.OpenRead(output)){result=BitmapFrame.Create(fs,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);}
                if(result.PixelWidth!=W||result.PixelHeight!=H)error="결과 크기("+result.PixelWidth+"×"+result.PixelHeight+")가 사진과 달라요.";
                else{
                    var px=new byte[W*H*4];new FormatConvertedBitmap(result,PixelFormats.Bgra32,null,0).CopyPixels(px,W*4,0);
                    alpha=new byte[W*H];for(int i=0;i<alpha.Length;i++)alpha[i]=px[i*4+3];
                }
            }
        }catch(OperationCanceledException){error="중지했어요.";}
        catch(System.ComponentModel.Win32Exception){error="배경 제거 실행기(uv)를 찾을 수 없어요.";}
        catch(Exception x){error=x.Message;}
        finally{ticker.Stop();try{IOFile.Delete(input);}catch(Exception){}try{IOFile.Delete(output);}catch(Exception){}}
        if(bgCancel==cancel)bgCancel=null;
        if(job!=bgJob||closed)return; // 창을 닫았거나 다시 시작한 뒤 늦게 온 결과는 버립니다.
        if(alpha!=null){
            mask=mask==null?alpha:Min(mask,alpha);
            RefreshComposite(new Int32Rect(0,0,W,H));backgroundDone=true;Snapshot();
            info.Text="배경을 지웠어요 ("+(int)started.Elapsed.TotalSeconds+"초). 잘못 지워진 곳은 '복원', 남은 배경은 '더 지우기'로 칠하세요.";
        }else if(cacheMiss){
            var answer=CardNotice.Show(owner,"배경 제거 모델(isnet-general-use, 약 180MB)과 실행 패키지가 아직 이 컴퓨터에 없어요.\n처음 한 번 인터넷으로 내려받을까요? 사진은 밖으로 보내지 않아요.","배경 제거 준비",MessageBoxButton.YesNo);
            if(answer==MessageBoxResult.Yes){BuildSubBar();StartBackgroundRemoval(false);return;}
            info.Text="배경 제거를 준비하지 않았어요. 펜·지우기 등 다른 편집은 그대로 쓸 수 있어요.";
        }else info.Text="배경 제거 실패: "+error+" (다른 편집은 그대로 쓸 수 있어요)";
        BuildSubBar();
    }
    static byte[] Min(byte[] a,byte[] b){var r=new byte[a.Length];for(int i=0;i<a.Length;i++)r[i]=Math.Min(a[i],b[i]);return r;}
    // 성공하면 null, 실패하면 오류 출력(stderr)을 돌려줍니다. 경로는 앱이 만든 임시 파일뿐이라 사용자 문자열이 명령에 섞이지 않아요.
    static string RunCutout(string input,string output,bool offline,CancellationToken token){
        string agentDir=AppDomain.CurrentDomain.BaseDirectory;
        string uv=IOPath.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".local","bin","uv.exe");
        if(!IOFile.Exists(uv))uv="uv.exe";
        string script=IOPath.Combine(agentDir,"photo-cutout.py");
        var args=new StringBuilder("run ");
        if(offline)args.Append("--offline --no-python-downloads ");
        args.Append("--script \"").Append(script).Append("\" ");
        if(offline)args.Append("--offline ");
        args.Append("--padding 0 -- \"").Append(input).Append("\" \"").Append(output).Append("\"");
        var info=new ProcessStartInfo(uv,args.ToString()){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8,WorkingDirectory=agentDir};
        info.EnvironmentVariables["OMP_NUM_THREADS"]="2";info.EnvironmentVariables["PYTHONUTF8"]="1";
        using(var p=Process.Start(info)){
            p.StandardOutput.ReadToEndAsync();var stderr=p.StandardError.ReadToEndAsync();
            var limit=Stopwatch.StartNew();
            while(!p.WaitForExit(250)){
                if(token.IsCancellationRequested||limit.Elapsed.TotalMinutes>(offline?5:20)){
                    try{p.Kill();}catch(Exception){}
                    if(token.IsCancellationRequested)throw new OperationCanceledException();
                    return "시간이 너무 오래 걸려 멈췄어요.";
                }
            }
            p.WaitForExit();
            string err=stderr.Result;
            if(p.ExitCode!=0||!IOFile.Exists(output))return String.IsNullOrWhiteSpace(err)?"종료 코드 "+p.ExitCode:err;
            return null;
        }
    }

    // ───────── 실행 취소 ─────────
    void InkChanged(object s,StrokeCollectionChangedEventArgs e){inkDirty=true;}
    void Snapshot(){
        var next=new EditState{Ink=ink.Strokes.Clone(),Marks=marks.Select(m=>m.Clone()).ToList(),Mask=mask,Crop=crop,OutW=outW,OutH=outH};
        if(at>=0&&Same(history[at],next)){inkDirty=false;UpdateUndo();return;} // 바뀐 게 없으면 실행 취소 칸을 늘리지 않습니다.
        if(at<history.Count-1)history.RemoveRange(at+1,history.Count-at-1);
        history.Add(next);
        if(history.Count>40)history.RemoveAt(0);
        at=history.Count-1;inkDirty=false;UpdateUndo();
    }
    static bool Same(EditState a,EditState b){
        if(!ReferenceEquals(a.Mask,b.Mask)||!a.Crop.Equals(b.Crop)||a.OutW!=b.OutW||a.OutH!=b.OutH)return false;
        if(a.Marks.Count!=b.Marks.Count||a.Ink.Count!=b.Ink.Count)return false;
        for(int i=0;i<a.Marks.Count;i++){var x=a.Marks[i];var y=b.Marks[i];
            if(x.Kind!=y.Kind||x.A!=y.A||x.B!=y.B||x.Color!=y.Color||x.Width!=y.Width||x.Text!=y.Text||x.FontSize!=y.FontSize)return false;}
        for(int i=0;i<a.Ink.Count;i++){if(a.Ink[i].StylusPoints.Count!=b.Ink[i].StylusPoints.Count||a.Ink[i].GetBounds()!=b.Ink[i].GetBounds()||a.Ink[i].DrawingAttributes.Color!=b.Ink[i].DrawingAttributes.Color)return false;}
        return true;
    }
    void Restore(EditState st){
        ink.Strokes.StrokesChanged-=InkChanged;
        ink.Strokes=st.Ink.Clone();ink.Strokes.StrokesChanged+=InkChanged;
        marks=st.Marks.Select(m=>m.Clone()).ToList();
        bool maskChanged=!ReferenceEquals(mask,st.Mask);mask=st.Mask;
        crop=st.Crop;outW=st.OutW;outH=st.OutH;selected=null;inkDirty=false;
        if(maskChanged)RefreshComposite(new Int32Rect(0,0,W,H));
        RenderMarks();ShowSelection();DrawCrop();UpdateUndo();BuildSubBar();
    }
    void Undo(){CommitText();if(at<=0)return;at--;Restore(history[at]);}
    void Redo(){CommitText();if(at>=history.Count-1)return;at++;Restore(history[at]);}
    void UpdateUndo(){if(undoButton!=null)undoButton.IsEnabled=at>0;if(redoButton!=null)redoButton.IsEnabled=at<history.Count-1;}

    // ───────── 확대 ─────────
    void FitZoom(){
        // ChatGPT처럼 사진을 가운데 적당한 크기로 두고, 둘레로 흐린 채팅이 보이게 합니다.
        double vw=Math.Max(100,scroller.ActualWidth*.7),vh=Math.Max(100,scroller.ActualHeight-260);
        SetZoom(Math.Min(1,Math.Min(vw/W,vh/H)));
    }
    void SetZoom(double z){
        z=Math.Max(.02,Math.Min(8,z));zoom.ScaleX=zoom.ScaleY=z;zoomLabel.Text=Math.Round(z*100)+"%";
        ShowSelection();DrawCrop();
        if(editingBox!=null)editingBox.BorderThickness=new Thickness(1.5/z);
    }

    // ───────── 적용·저장 ─────────
    void Apply(){
        CommitText();
        if(bgCancel!=null){info.Text="배경 분리가 끝난 뒤 적용해 주세요 (또는 중지).";return;}
        bool changed=!SameAsStart();
        if(!changed){Finish(sourcePath);return;}
        try{
            System.IO.Directory.CreateDirectory(outputDir);
            string stem=IOPath.GetFileNameWithoutExtension(sourcePath);if(stem.Length>40)stem=stem.Substring(0,40);
            foreach(var c in IOPath.GetInvalidFileNameChars())stem=stem.Replace(c,'_');
            string target=IOPath.Combine(outputDir,stem+"-편집-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+"-"+Guid.NewGuid().ToString("N").Substring(0,6)+".png");
            string temp=target+".tmp";
            // 화면을 찍는 게 아니라, 원본 크기의 사진판(사진+펜+도형/글자)을 정한 픽셀 크기로 다시 그립니다. 체크무늬·선택 표시는 빠집니다.
            UpdateLayout();
            var dv=new DrawingVisual();
            RenderOptions.SetBitmapScalingMode(dv,BitmapScalingMode.HighQuality);
            using(var dc=dv.RenderOpen()){
                var vb=new VisualBrush(artboard){ViewboxUnits=BrushMappingMode.Absolute,Viewbox=new Rect(crop.X,crop.Y,crop.Width,crop.Height),Stretch=Stretch.Fill,AlignmentX=AlignmentX.Left,AlignmentY=AlignmentY.Top};
                RenderOptions.SetBitmapScalingMode(vb,BitmapScalingMode.HighQuality);
                dc.DrawRectangle(vb,null,new Rect(0,0,outW,outH));
            }
            var rtb=new RenderTargetBitmap(outW,outH,96,96,PixelFormats.Pbgra32);rtb.Render(dv);
            using(var fs=IOFile.Create(temp)){var enc=new PngBitmapEncoder();enc.Frames.Add(BitmapFrame.Create(rtb));enc.Save(fs);}
            using(var fs=IOFile.OpenRead(temp)){
                var check=BitmapFrame.Create(fs,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
                if(check.PixelWidth!=outW||check.PixelHeight!=outH)throw new InvalidOperationException("저장한 그림 크기가 맞지 않아요.");
            }
            IOFile.Move(temp,target);
            Finish(target);
        }catch(Exception x){CardNotice.Show(owner,"편집한 사진을 저장하지 못했어요. 기존 첨부는 그대로예요.\n"+x.Message);}
    }
    // 처음과 같은 상태(아무것도 그리지 않음·마스크 없음·자르기/크기 그대로)면 원본을 그대로 씁니다.
    bool SameAsStart(){
        return ink.Strokes.Count==0&&marks.Count==0&&mask==null&&crop.Equals(new Int32Rect(0,0,W,H))&&outW==W&&outH==H;
    }
    // 닫기: 바뀐 게 있으면 한 번 묻고, 원래 첨부는 그대로 둡니다.
    public void RequestClose(){
        if(closed)return;
        CommitText();
        if(!SameAsStart()&&CardNotice.Show(owner,"편집한 내용을 버리고 닫을까요? 원래 첨부는 그대로 남아요.","사진 편집",MessageBoxButton.YesNo)!=MessageBoxResult.Yes)return;
        Finish(null);
    }
    void Finish(string result){
        if(closed)return;closed=true;
        bgJob++;if(bgCancel!=null)bgCancel.Cancel();
        var parent=Parent as Panel;if(parent!=null)parent.Children.Remove(this);
        if(finished!=null)finished(result);
    }
}
