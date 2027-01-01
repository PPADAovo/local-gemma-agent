using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Windows.Data.Pdf;
using Windows.Foundation;

partial class DesktopChat {
    static readonly Regex ReplyPath=new Regex(
        @"(?<![\w:/\\])(?<uri>file:///)?(?<file>[a-z]:[\\/][^:*?""<>|\r\n`]{1,1000}?\.[a-z0-9]{1,12})(?=$|[\s*""'`,;:!?<>\]\)}|]|[.。](?![\w])|은|는|이|가|을|를|에서|으로|와|과)",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    static readonly Regex PhotoType=new Regex(@"^\.(?:jpe?g|jfif|png|gif|bmp|tiff?|webp|heic|heif|ico)$",RegexOptions.IgnoreCase);
    static readonly Regex PrivateFile=new Regex(@"(?:^|[\\/])(?:\.ssh|\.aws|\.gnupg|\.git|\.env(?:\..*)?|(?:.*(?:credentials?|secrets?|passwords?|tokens?|비밀번호|두뇌설정|개발자설정)|preferences|cookies|auth|id_rsa)(?:[._-][^\\/]*)?)($|[\\/])",RegexOptions.IgnoreCase);
    static readonly SemaphoreSlim PreviewSlots=new SemaphoreSlim(2);

    // Treat paths in prose as references only. Never open a program or access a network share to render them.
    static string LocalPreviewPath(string raw){
        try{
            if(String.IsNullOrWhiteSpace(raw)||!Regex.IsMatch(raw,@"^[a-zA-Z]:[\\/]")||raw.IndexOf(':',2)>=0)return null;
            string file=Path.GetFullPath(raw);
            if(PrivateFile.IsMatch(file)||IsInternalTemp(file)||Regex.IsMatch(file,@"\\(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|\\|$)",RegexOptions.IgnoreCase))return null;
            var drive=new DriveInfo(Path.GetPathRoot(file));
            if(drive.DriveType!=DriveType.Fixed && drive.DriveType!=DriveType.Removable)return null;
            string parent=drive.RootDirectory.FullName;
            foreach(string part in file.Substring(parent.Length).Split('\\')){
                parent=Path.Combine(parent,part);
                if((File.GetAttributes(parent)&(FileAttributes.ReparsePoint|FileAttributes.Offline|FileAttributes.Device))!=0)return null;
            }
            return File.Exists(file)?file:null;
        }catch(Exception){return null;}
    }
    static IEnumerable<string> ReplyPaths(string text){
        string fence=null;
        using(var lines=new StringReader(text??"")){
            int remaining=120;
            for(string line;(line=lines.ReadLine())!=null;){
                string trimmed=line.TrimStart();
                if(fence!=null){if(trimmed.StartsWith(fence,StringComparison.Ordinal))fence=null;continue;}
                if(trimmed.StartsWith("```")||trimmed.StartsWith("~~~")){fence=trimmed.Substring(0,3);continue;}
                if(!line.Contains(":"))continue;
                string withoutWeb=Regex.Replace(line,@"(?i)https?://[^\s<>]+","");
                foreach(Match m in ReplyPath.Matches(withoutWeb)){
                    if(--remaining<0)yield break;
                    string path=m.Groups["file"].Value;
                    if(m.Groups["uri"].Success)path=Uri.UnescapeDataString(path);
                    yield return path;
                }
            }
        }
    }
    void AddReplyPreviews(Panel body,string text,List<OutFile> outputs,string capture){
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if(!String.IsNullOrEmpty(capture))seen.Add(capture);
        bool single=outputs.Count==1;
        foreach(var f in outputs)if(single||f.Status=="deleted")seen.Add(f.Path);
        var files=outputs.Where(f=>f.Status!="deleted").Select(f=>f.Path).Concat(ReplyPaths(text))
            .Select(LocalPreviewPath).Where(p=>p!=null&&seen.Add(p)).Take(36).ToArray();
        if(files.Length==0)return;
        string[] photos=files.Where(f=>PhotoType.IsMatch(Path.GetExtension(f))).ToArray();
        var strip=new WrapPanel{Margin=new Thickness(0,9,0,0)};
        body.Children.Add(strip);
        var more=new Button{HorizontalAlignment=HorizontalAlignment.Left,Foreground=Brushes.DimGray};
        int shown=0;
        Action expand=()=>{
            int end=Math.Min(shown+6,files.Length);
            while(shown<end){
                string file=files[shown++];
                double width=files.Length==1?326:files.Length==2?282:222;
                var item=new StackPanel();
                var card=new Border{Width=width,Background=Brushes.White,BorderBrush=new SolidColorBrush(Color.FromRgb(222,226,231)),
                    BorderThickness=new Thickness(1),CornerRadius=new CornerRadius(12),Padding=new Thickness(6),Child=item,Margin=new Thickness(0,0,9,9)};
                item.Children.Add(PreviewBody(file,photos,files.Length==1?220:146));
                var caption=new DockPanel{Margin=new Thickness(5,6,0,1)};
                var menuBtn=MessageAction("파일 메뉴","\uE712");
                var menu=new ContextMenu();menuBtn.ContextMenu=menu;
                Action<string,Action> option=(name,action)=>{
                    var entry=new MenuItem{Header=name};
                    entry.Click+=(sender,args)=>{try{action();}catch(Exception error){status.Text=error.Message;}};
                    menu.Items.Add(entry);
                };
                option("폴더에서 보기",()=>System.Diagnostics.Process.Start("explorer.exe","/select,\""+file+"\""));
                option("경로 복사",()=>Clipboard.SetText(file));
                menuBtn.Click+=(s,e)=>{menu.PlacementTarget=menuBtn;menu.IsOpen=true;};
                DockPanel.SetDock(menuBtn,Dock.Right);caption.Children.Add(menuBtn);
                var labels=new StackPanel{ToolTip=file};
                labels.Children.Add(new TextBlock{Text=Path.GetFileName(file),FontSize=13,FontWeight=FontWeights.SemiBold,TextTrimming=TextTrimming.CharacterEllipsis});
                string type=Path.GetExtension(file).TrimStart('.').ToUpperInvariant(),info=type;
                try{info+="  ·  "+Size(new FileInfo(file).Length);}catch(IOException){}catch(UnauthorizedAccessException){}
                labels.Children.Add(new TextBlock{Text=info,FontSize=11,Foreground=Brushes.DimGray,Margin=new Thickness(0,2,0,0)});
                caption.Children.Add(labels);item.Children.Add(caption);strip.Children.Add(card);
            }
            more.Content="미리보기 더 보기  ("+(files.Length-shown)+"개 남음)";
            more.Visibility=shown<files.Length?Visibility.Visible:Visibility.Collapsed;
        };
        more.Click+=(s,e)=>expand();expand();
        if(shown<files.Length)body.Children.Add(more);
    }
    Button PreviewBody(string file,string[] photos,double height){
        int index=Array.IndexOf(photos,file);
        string ext=Path.GetExtension(file).ToLowerInvariant();
        var label=new TextBlock{Text=ext.TrimStart('.').ToUpperInvariant(),Foreground=Brushes.DimGray,
            FontWeight=FontWeights.SemiBold,HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};
        var surface=new Grid{Height=height,ClipToBounds=true};surface.Children.Add(label);
        var button=new Button{Content=surface,Background=new SolidColorBrush(Color.FromRgb(246,248,250)),
            HorizontalContentAlignment=HorizontalAlignment.Stretch,Padding=new Thickness(4),ToolTip=file};
        bool openDocument=Regex.IsMatch(ext,@"^\.(pdf|docx|xlsx|pptx|hwpx|txt|md|hwp|doc|xls|ppt|mp3|wav|mp4|mov|m4a)$");
        AutomationProperties.SetName(button,Path.GetFileName(file)+(index>=0?" 크게 보기":openDocument?" 열기":" 위치 보기"));
        button.Click+=(s,e)=>{
            try{
                if(LocalPreviewPath(file)==null){status.Text="파일 위치를 확인해 주세요.";return;}
                if(index>=0)ShowChatPhoto(photos,index,button);
                else if(openDocument)System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(file){UseShellExecute=true});
                else System.Diagnostics.Process.Start("explorer.exe","/select,\""+file+"\"");
            }catch(Exception error){status.Text=error.Message;}
        };
        FillPreview(surface,label,file,ext,index>=0);
        return button;
    }
    static async void FillPreview(Grid surface,TextBlock label,string file,string ext,bool photo){
        await PreviewSlots.WaitAsync();
        try{
            var content=await Task.Run(async()=>{
                if(LocalPreviewPath(file)==null)return null;
                long length=new FileInfo(file).Length;
                if(photo&&length<=64L*1024*1024)return (object)PhotoThumbnail(file);
                if(ext==".pdf"&&length<=48L*1024*1024)return await PdfThumbnail(file);
                if(IsCodeLike(file)||ext==".tsv"||ext==".srt"){
                    using(var reader=new StreamReader(file,Encoding.UTF8,true)){
                        var chars=new char[600];var text=new string(chars,0,reader.ReadBlock(chars,0,chars.Length));
                        return text.IndexOf('\0')>=0?"":text.Trim();
                    }
                }
                return DesktopDocumentPreview.Read(file);
            });
            if(content is BitmapSource){
                surface.Children.Clear();
                surface.Children.Add(new Image{Source=(BitmapSource)content,Stretch=Stretch.Uniform,StretchDirection=StretchDirection.DownOnly,SnapsToDevicePixels=true});
            }else if(!String.IsNullOrWhiteSpace(content as string)){
                surface.Background=Brushes.White;
                label.Text=(string)content;label.FontSize=12.5;label.FontWeight=FontWeights.Normal;label.LineHeight=19;
                label.HorizontalAlignment=HorizontalAlignment.Stretch;label.VerticalAlignment=VerticalAlignment.Top;
                label.Foreground=new SolidColorBrush(Color.FromRgb(45,55,65));label.Padding=new Thickness(8);
                label.TextWrapping=TextWrapping.Wrap;label.TextTrimming=TextTrimming.CharacterEllipsis;label.MaxHeight=surface.Height;
            }else label.Text+="  ·  미리보기 없음";
        }catch(Exception){label.Text+="  ·  미리보기 불가";}
        finally{PreviewSlots.Release();}
    }

    // Bound the longer edge, including very tall screenshots. Never upscale while decoding.
    static BitmapImage PhotoThumbnail(string file){
        using(var stream=File.OpenRead(file)){
            var frame=BitmapFrame.Create(stream,BitmapCreateOptions.DelayCreation,BitmapCacheOption.None);
            int width=frame.PixelWidth,height=frame.PixelHeight;
            if(width<=0||height<=0||(long)width*height>100000000)return null;
            stream.Position=0;
            var image=new BitmapImage();image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.StreamSource=stream;
            if(Math.Max(width,height)>480){
                if(width>height)image.DecodePixelWidth=480;else image.DecodePixelHeight=480;
            }
            image.EndInit();image.Freeze();return image;
        }
    }

    // Use the system PDF renderer without launching a browser or an external viewer.
    static Task<T> PdfReady<T>(IAsyncOperation<T> op){
        var done=new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        op.Completed=(finished,state)=>{try{done.TrySetResult(finished.GetResults());}catch(Exception ex){done.TrySetException(ex);}};
        return done.Task;
    }
    static async Task<BitmapImage> PdfThumbnail(string file){
        var input=await PdfReady(Windows.Storage.StorageFile.GetFileFromPathAsync(file));
        var pdf=await PdfReady(PdfDocument.LoadFromFileAsync(input));
        using(var page=pdf.GetPage(0))
        using(var buffer=new Windows.Storage.Streams.InMemoryRandomAccessStream()){
            var size=page.Size;
            if(size.Width<=0||size.Height<=0)return null;
            double factor=540/Math.Max(size.Width,size.Height);
            var options=new PdfPageRenderOptions{DestinationWidth=(uint)Math.Max(1,size.Width*factor),DestinationHeight=(uint)Math.Max(1,size.Height*factor)};
            var render=page.RenderToStreamAsync(buffer,options);
            var done=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            render.Completed=(op,state)=>{try{op.GetResults();done.TrySetResult(true);}catch(Exception ex){done.TrySetException(ex);}};
            await done.Task;
            buffer.Seek(0);
            using(var reader=new Windows.Storage.Streams.DataReader(buffer)){
                var data=new byte[await PdfReady<uint>(reader.LoadAsync((uint)buffer.Size))];
                reader.ReadBytes(data);
                using(var ms=new MemoryStream(data)){
                    var bmp=new BitmapImage();bmp.BeginInit();bmp.CacheOption=BitmapCacheOption.OnLoad;bmp.StreamSource=ms;bmp.EndInit();bmp.Freeze();
                    return bmp;
                }
            }
        }
    }
}
