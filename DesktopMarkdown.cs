using System;
using System.Diagnostics;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Xml.Linq;
using System.Text.RegularExpressions;
using System.Text;
using System.Collections.Generic;
using Markdig;
using WpfMath.Controls;

partial class DesktopChat {
    // Resolve Markdig when rendering an answer, outside DesktopChat initialization.
    static class AnswerMarkdown {
        internal static readonly MarkdownPipeline Pipeline=new MarkdownPipelineBuilder().UsePipeTables().UseMathematics().DisableHtml().Build();
    }
    static readonly Brush codeTint=new SolidColorBrush(Color.FromRgb(242,244,247));
    static readonly Brush answerLinkBlue=new SolidColorBrush(Color.FromRgb(19,95,216));
    static readonly FontFamily CodeFont=new FontFamily("Consolas, Noto Sans KR, Malgun Gothic");
    static FrameworkElement Equation(string value){
        string tex=Regex.Replace(value.Trim(),@"^(?:\\\[|\\\(|\$\$)|(?:\\\]|\\\)|\$\$)$","").Trim();
        var aligned=Regex.Match(tex,@"^\\begin\{(aligned|align\*?|gathered)\}([\s\S]*?)\\end\{\1\}$");
        if(aligned.Success){
            var grid=new Grid{Margin=new Thickness(0,4,0,4)};
            var rows=Regex.Split(aligned.Groups[2].Value,@"\\\\(?:\[[^\]]*\])?").Where(x=>!String.IsNullOrWhiteSpace(x)).ToArray();
            var cells=rows.Select(x=>Regex.Split(x,@"(?<!\\)&")).ToArray();
            int columns=cells.Length==0?0:cells.Max(x=>x.Length);
            for(int c=0;c<columns;c++)grid.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
            for(int r=0;r<cells.Length;r++){
                grid.RowDefinitions.Add(new RowDefinition{Height=GridLength.Auto});
                for(int c=0;c<cells[r].Length;c++){
                    var cell=Equation(cells[r][c]);cell.Margin=new Thickness(c==0?0:4,3,0,3);
                    cell.HorizontalAlignment=columns==1?HorizontalAlignment.Center:c%2==0?HorizontalAlignment.Right:HorizontalAlignment.Left;
                    Grid.SetRow(cell,r);Grid.SetColumn(cell,c);grid.Children.Add(cell);
                }
            }
            return grid;
        }
        try{
            var formula=new FormulaControl{Formula=tex,Scale=17,VerticalAlignment=VerticalAlignment.Center};
            if(!formula.HasError)return formula;
        }catch(ArgumentException){}
        return new TextBlock{Text=tex,TextWrapping=TextWrapping.Wrap,FontFamily=new FontFamily("Cambria Math")};
    }
    static bool IsEquation(XElement e){return ((string)e.Attribute("class")??"").Split(' ').Contains("math");}
    static string TableClipboard(XElement table){
        return String.Join("\r\n",table.Descendants("tr").Select(r=>String.Join("\t",r.Elements().Select(c=>Regex.Replace(c.Value,@"[\r\n\t]+"," ").Trim()))));
    }
    void AddInlines(InlineCollection target,XElement parent){
        foreach(var node in parent.Nodes()){
            var e=node as XElement;
            if(e==null){
                var t=node as XText;
                if(t==null)continue;
                string value=parent.Name.LocalName=="p" && node==parent.FirstNode
                    ? Regex.Replace(t.Value,@"^\[([ xX])\]\s+",m=>m.Groups[1].Value==" "?"☐ ":"☑ ") : t.Value;
                if(node.PreviousNode is XElement && ((XElement)node.PreviousNode).Name.LocalName=="br")value=value.TrimStart('\r','\n');
                target.Add(new Run(value));
                continue;
            }
            string tag=e.Name.LocalName;
            if(IsEquation(e)){target.Add(new InlineUIContainer(Equation(e.Value)));continue;}
            if(tag=="br"){target.Add(new LineBreak());continue;}
            Uri uri;
            if(tag=="a" && Uri.TryCreate((string)e.Attribute("href"),UriKind.Absolute,out uri) &&
                (uri.Scheme==Uri.UriSchemeHttp||uri.Scheme==Uri.UriSchemeHttps)){
                var link=new Hyperlink{NavigateUri=uri,ToolTip=uri.AbsoluteUri,
                    Foreground=answerLinkBlue,Cursor=System.Windows.Input.Cursors.Hand};
                link.RequestNavigate+=(sender,args)=>{
                    args.Handled=true;
                    try{OpenPersonalChrome(args.Uri);}
                    catch(Exception ex){status.Text="링크를 열 수 없습니다. "+ex.Message;}
                };
                AddInlines(link.Inlines,e);
                if(!new TextRange(link.ContentStart,link.ContentEnd).Text.TrimEnd().EndsWith("↗",StringComparison.Ordinal))
                    link.Inlines.Add(new Run(" ↗"));
                target.Add(link);continue;
            }
            Span span=tag=="strong"?(Span)new Bold():tag=="em"?new Italic():new Span();
            if(tag=="code"){span.FontFamily=CodeFont;span.Background=codeTint;}
            AddInlines(span.Inlines,e);target.Add(span);
        }
    }
    Block ScheduleCard(string body){
        var lines=body.Replace("\r","").Trim('\n').Split('\n');
        string title=lines.Length>0&&lines[0].Trim().Length>0?lines[0].Trim():"예약 작업";
        string when=lines.Length>1?lines[1].Trim():"";
        var grid=new Grid();
        grid.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
        grid.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
        grid.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
        var glyph=new TextBlock{Text="\uE823",FontFamily=new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),FontSize=18,
            Foreground=new SolidColorBrush(Color.FromRgb(64,64,64)),HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};
        var icon=new Border{Width=40,Height=40,CornerRadius=new CornerRadius(10),Background=new SolidColorBrush(Color.FromRgb(241,243,246)),Child=glyph,VerticalAlignment=VerticalAlignment.Center};
        var text=new StackPanel{Margin=new Thickness(12,0,12,0),VerticalAlignment=VerticalAlignment.Center};
        text.Children.Add(new TextBlock{Text=title,FontSize=14,FontWeight=FontWeights.SemiBold,TextTrimming=TextTrimming.CharacterEllipsis,Foreground=new SolidColorBrush(Color.FromRgb(20,20,20))});
        if(when.Length>0)text.Children.Add(new TextBlock{Text=when,FontSize=13,Margin=new Thickness(0,3,0,0),Foreground=new SolidColorBrush(Color.FromRgb(110,110,110))});
        var label=new TextBlock{Text="열기",FontSize=13,Foreground=new SolidColorBrush(Color.FromRgb(20,20,20)),HorizontalAlignment=HorizontalAlignment.Center,VerticalAlignment=VerticalAlignment.Center};
        var normal=new SolidColorBrush(Colors.White);var hover=new SolidColorBrush(Color.FromRgb(245,245,245));
        var open=new Border{Child=label,Padding=new Thickness(12,5,12,5),CornerRadius=new CornerRadius(8),BorderThickness=new Thickness(1),
            BorderBrush=new SolidColorBrush(Color.FromRgb(225,225,225)),Background=normal,VerticalAlignment=VerticalAlignment.Center,
            Cursor=System.Windows.Input.Cursors.Hand,ToolTip="예약 목록에서 보기·삭제"};
        open.MouseEnter+=(s,a)=>open.Background=hover;open.MouseLeave+=(s,a)=>open.Background=normal;
        open.MouseLeftButtonUp+=(s,a)=>{a.Handled=true;try{RailPage("예약");}catch(Exception ex){status.Text="예약 목록을 열지 못했습니다. "+ex.Message;}};
        Grid.SetColumn(text,1);Grid.SetColumn(open,2);
        grid.Children.Add(icon);grid.Children.Add(text);grid.Children.Add(open);
        var frame=new Border{Child=grid,Padding=new Thickness(12),CornerRadius=new CornerRadius(14),Background=Brushes.White,
            BorderBrush=new SolidColorBrush(Color.FromRgb(232,232,232)),BorderThickness=new Thickness(1),MaxWidth=620,HorizontalAlignment=HorizontalAlignment.Left};
        return new BlockUIContainer(frame){Margin=new Thickness(0,8,0,10)};
    }
    // 사용 가이드 카드(2026-12-08): ```guide 블록을 눌러서 펼치는 목록으로 그립니다.
    // "# 제목"이 한 칸, 그 아래 줄이 펼친 내용입니다. "- "는 글머리표, "▶ "는 눌러서 입력창에 넣는 예시 요청입니다.
    Block GuideCard(string body){
        var list=new StackPanel();
        var frame=new Border{Child=list,CornerRadius=new CornerRadius(14),Background=Brushes.White,BorderBrush=new SolidColorBrush(Color.FromRgb(228,231,234)),BorderThickness=new Thickness(1),MaxWidth=680,HorizontalAlignment=HorizontalAlignment.Left,ClipToBounds=true};
        StackPanel content=null;
        foreach(string raw in body.Replace("\r","").Split('\n')){
            string line=raw.TrimEnd();
            if(line.StartsWith("# ")){
                var head=new Grid{Background=Brushes.Transparent,Cursor=System.Windows.Input.Cursors.Hand};
                head.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1,GridUnitType.Star)});
                head.ColumnDefinitions.Add(new ColumnDefinition{Width=GridLength.Auto});
                head.Children.Add(new TextBlock{Text=line.Substring(2).Trim(),FontSize=14.5,FontWeight=FontWeights.SemiBold,Foreground=new SolidColorBrush(Color.FromRgb(32,34,38)),TextWrapping=TextWrapping.Wrap});
                var chevron=new TextBlock{Text="",FontFamily=new FontFamily("Segoe Fluent Icons, Segoe MDL2 Assets"),FontSize=11,Foreground=Brushes.DimGray,VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(10,0,0,0),RenderTransformOrigin=new Point(.5,.5)};
                Grid.SetColumn(chevron,1);head.Children.Add(chevron);
                var section=new StackPanel{Visibility=Visibility.Collapsed,Margin=new Thickness(16,0,16,12)};
                var top=new Border{Child=head,Padding=new Thickness(16,12,16,12),Background=Brushes.Transparent};
                var normal=Brushes.Transparent;var hover=new SolidColorBrush(Color.FromRgb(246,247,248));
                top.MouseEnter+=(s,a)=>top.Background=hover;top.MouseLeave+=(s,a)=>top.Background=normal;
                top.MouseLeftButtonUp+=(s,a)=>{bool open=section.Visibility!=Visibility.Visible;section.Visibility=open?Visibility.Visible:Visibility.Collapsed;chevron.RenderTransform=open?new RotateTransform(180):null;if(open)Appear(section);};
                var item=new StackPanel();item.Children.Add(top);item.Children.Add(section);
                list.Children.Add(new Border{Child=item,BorderBrush=new SolidColorBrush(Color.FromRgb(236,238,240)),BorderThickness=new Thickness(0,list.Children.Count==0?0:1,0,0)});
                System.Windows.Automation.AutomationProperties.SetName(top,line.Substring(2).Trim()+" 펼치기");
                content=section;continue;
            }
            if(content==null||line.Trim().Length==0)continue;
            if(line.StartsWith("▶ ")){
                string example=line.Substring(2).Trim();
                var chip=new Border{CornerRadius=new CornerRadius(9),Background=new SolidColorBrush(Color.FromRgb(242,244,246)),Padding=new Thickness(10,5,10,5),Margin=new Thickness(0,4,0,2),HorizontalAlignment=HorizontalAlignment.Left,Cursor=System.Windows.Input.Cursors.Hand,ToolTip="눌러서 입력창에 넣기",
                    Child=new TextBlock{Text="“"+example+"”  ↵",FontSize=13,Foreground=new SolidColorBrush(Color.FromRgb(45,48,52)),TextWrapping=TextWrapping.Wrap}};
                chip.MouseLeftButtonUp+=(s,a)=>{a.Handled=true;input.Text=example;input.CaretIndex=input.Text.Length;input.Focus();};
                content.Children.Add(chip);continue;
            }
            bool bullet=line.TrimStart().StartsWith("- ");
            string text=bullet?line.TrimStart().Substring(2):line;
            var block=new TextBlock{FontSize=13.5,TextWrapping=TextWrapping.Wrap,Foreground=new SolidColorBrush(Color.FromRgb(70,73,77)),Margin=new Thickness(bullet?4:0,3,0,3),LineHeight=21};
            if(bullet)block.Inlines.Add(new Run("•  "));
            var parts=text.Split(new[]{"**"},StringSplitOptions.None);
            for(int k=0;k<parts.Length;k++){if(parts[k].Length==0)continue;var run=new Run(parts[k]);if(k%2==1){run.FontWeight=FontWeights.SemiBold;run.Foreground=new SolidColorBrush(Color.FromRgb(32,34,38));}block.Inlines.Add(run);}
            content.Children.Add(block);
        }
        return new BlockUIContainer(frame){Margin=new Thickness(0,8,0,10)};
    }
    void AddBlocks(BlockCollection blocks,XElement root){
        foreach(var e in root.Elements()){
            string tag=e.Name.LocalName;
            if(tag=="pre"){
                var source=e.Element("code");
                string language=source==null?"":((string)source.Attribute("class")??"").Replace("language-","");
                // 예약 카드 (2026-12-08): ```schedule 블록(첫 줄 이름, 둘째 줄 "한 번 · 오전 9:53")을 시계 아이콘 · 이름 · 일정 · 열기 버튼 카드로 그립니다.
                if(language=="schedule"){blocks.Add(ScheduleCard((source??e).Value));continue;}
                if(language=="guide"){blocks.Add(GuideCard((source??e).Value));continue;}
                string code=(source??e).Value;
                var panel=new StackPanel();
                var header=new DockPanel{Margin=new Thickness(0,0,0,6)};
                var copy=Copy(code,"코드 복사");DockPanel.SetDock(copy,Dock.Right);header.Children.Add(copy);
                var wrap=new Button{Content="줄 바꿈",ToolTip="긴 코드 줄을 창 너비에 맞춰 보기",FontSize=13,Padding=new Thickness(7,3,7,3),Foreground=Brushes.DimGray};
                DockPanel.SetDock(wrap,Dock.Right);header.Children.Add(wrap);
                header.Children.Add(new TextBlock{Text=language.Length>0?language:"코드",Foreground=Brushes.DimGray,FontSize=13,VerticalAlignment=VerticalAlignment.Center});
                panel.Children.Add(header);
                var box=Readable(code.EndsWith("\n")?code.Substring(0,code.Length-1):code);
                box.FontSize=13;box.FontFamily=CodeFont;box.Padding=new Thickness(0);
                box.TextWrapping=TextWrapping.NoWrap;box.HorizontalScrollBarVisibility=ScrollBarVisibility.Auto;
                wrap.Click+=(s,args)=>{
                    bool enable=box.TextWrapping==TextWrapping.NoWrap;
                    box.HorizontalScrollBarVisibility=enable?ScrollBarVisibility.Disabled:ScrollBarVisibility.Auto;
                    box.TextWrapping=enable?TextWrapping.Wrap:TextWrapping.NoWrap;
                    wrap.Content=enable?"줄 바꿈 해제":"줄 바꿈";
                    wrap.ToolTip=enable?"코드를 원래 줄 길이로 보기":"긴 코드 줄을 창 너비에 맞춰 보기";
                };
                panel.Children.Add(box);
                blocks.Add(new BlockUIContainer(new Border{Child=panel,Padding=new Thickness(12),CornerRadius=new CornerRadius(9),Background=codeTint}){Margin=new Thickness(0,6,0,10)});
                continue;
            }
            if(tag=="ul"||tag=="ol"){
                System.Windows.Documents.List list=null;
                int next;if(!Int32.TryParse((string)e.Attribute("start"),out next)||next<1)next=1;
                foreach(var li in e.Elements("li")){
                    var marker=tag=="ol"?TextMarkerStyle.Decimal:
                        Regex.IsMatch(li.Value,@"^\s*\[[ xX]\]\s")?TextMarkerStyle.None:TextMarkerStyle.Disc;
                    if(list==null||list.MarkerStyle!=marker){
                        list=new System.Windows.Documents.List{MarkerStyle=marker,Padding=new Thickness(marker==TextMarkerStyle.None?4:28,0,0,0),Margin=new Thickness(0,2,0,6),StartIndex=next};
                        blocks.Add(list);
                    }
                    if(next<Int32.MaxValue)next++;
                    var item=new ListItem();list.ListItems.Add(item);
                    var group=new XElement("root");var line=new XElement("p");
                    foreach(var n in li.Nodes()){
                        var child=n as XElement;
                        if(child!=null&&new[]{"ul","ol","p","blockquote","pre","table"}.Contains(child.Name.LocalName)){
                            if(!String.IsNullOrWhiteSpace(line.Value)){group.Add(line);line=new XElement("p");}
                            group.Add(new XElement(child));
                        }else line.Add(n);
                    }
                    if(!String.IsNullOrWhiteSpace(line.Value))group.Add(line);
                    AddBlocks(item.Blocks,group);foreach(var paragraph in item.Blocks.OfType<Paragraph>())paragraph.Margin=new Thickness(0);
                }
                continue;
            }
            if(tag=="table"){
                var table=new Table{CellSpacing=0,Margin=new Thickness(0,5,0,4)};
                var group=new TableRowGroup();table.RowGroups.Add(group);
                foreach(var row in e.Descendants("tr")){
                    var tr=new TableRow();group.Rows.Add(tr);
                    foreach(var cell in row.Elements()){
                        var p=new Paragraph{Margin=new Thickness(0)};AddInlines(p.Inlines,cell);
                        string alignment=((string)cell.Attribute("align")??"")+" "+((string)cell.Attribute("style")??"");
                        if(alignment.IndexOf("right",StringComparison.OrdinalIgnoreCase)>=0)p.TextAlignment=TextAlignment.Right;
                        else if(alignment.IndexOf("center",StringComparison.OrdinalIgnoreCase)>=0)p.TextAlignment=TextAlignment.Center;
                        var c=new TableCell(p){Padding=new Thickness(10,7,10,7),BorderBrush=Brushes.LightGray,BorderThickness=new Thickness(0,0,0,1)};
                        if(cell.Name.LocalName=="th"){c.Background=codeTint;c.FontWeight=FontWeights.Medium;}
                        tr.Cells.Add(c);
                    }
                }
                blocks.Add(table);
                var copyTable=Copy(TableClipboard(e),"표 복사");
                copyTable.ToolTip="행과 열을 유지해 복사";copyTable.HorizontalAlignment=HorizontalAlignment.Right;
                blocks.Add(new BlockUIContainer(copyTable){Margin=new Thickness(0,0,0,8)});continue;
            }
            if(tag=="blockquote"){var quote=new Section{BorderBrush=new SolidColorBrush(Color.FromRgb(225,227,230)),BorderThickness=new Thickness(3,0,0,0),Padding=new Thickness(17,0,0,0),Margin=new Thickness(0,5,0,12)};AddBlocks(quote.Blocks,e);foreach(var q in quote.Blocks.OfType<Paragraph>())q.Margin=new Thickness(0);blocks.Add(quote);continue;}
            var para=new Paragraph{Margin=new Thickness(0,0,0,9)};
            if(Regex.IsMatch(tag,"^h[1-6]$")){para.FontSize=tag=="h1"?20:tag=="h2"?17:15;para.FontWeight=FontWeights.Bold;para.LineHeight=para.FontSize*1.4;para.Margin=new Thickness(0,14,0,3);}
            if(IsEquation(e)){para.TextAlignment=TextAlignment.Center;para.Inlines.Add(new InlineUIContainer(Equation(e.Value)));}
            else if(tag=="hr"){blocks.Add(new BlockUIContainer(new Border{Height=1,Background=new SolidColorBrush(Color.FromRgb(224,227,230))}){Margin=new Thickness(0,17,0,20)});continue;}
            else AddInlines(para.Inlines,e);
            blocks.Add(para);
        }
    }
    static string NormalizeAnswer(string text,out string marker){
        // Keep code and escapes opaque while adapting model-generated Markdown.
        string token="GEMMA"+Guid.NewGuid().ToString("N");
        var saved=new List<string>();
        Func<string,string> protect=value=>{saved.Add(value);return token+(saved.Count-1)+"END";};
        var output=new StringBuilder();int offset=0;
        var fenceStart=new Regex(@"(?m)^ {0,3}(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$)");
        while(offset<text.Length){
            var start=fenceStart.Match(text,offset);if(!start.Success)break;
            output.Append(text.Substring(offset,start.Index-offset));
            string fence=start.Groups[1].Value;
            var end=Regex.Match(text.Substring(start.Index+start.Length),@"(?m)^ {0,3}"+Regex.Escape(fence[0].ToString())+"{"+fence.Length+@",}[ \t]*(?:\r?\n|$)");
            int length=end.Success?start.Length+end.Index+end.Length:text.Length-start.Index;
            output.Append(protect(text.Substring(start.Index,length)));output.Append('\n');offset=start.Index+length;
        }
        output.Append(text.Substring(offset));text=output.ToString();
        text=Regex.Replace(text,@"(?m)^(?:(?: {4}|\t)[^\r\n]*(?:\r?\n|$))+",m=>protect(m.Value)+"\n");
        text=Regex.Replace(text,@"(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|\\[\\`*_$]",m=>protect(m.Value));
        text=Regex.Replace(text,@"\\\[([\s\S]*?)\\\]|\\\(([^\n]*?)\\\)",m=>m.Groups[1].Success?"\n\n$$\n"+m.Groups[1].Value.Trim()+"\n$$\n\n":"$"+m.Groups[2].Value+"$");
        text=Regex.Replace(text,@"(?<!\$)\$\$(?!\$)([\s\S]*?)(?<!\$)\$\$(?!\$)",m=>"\n\n$$\n"+m.Groups[1].Value.Trim()+"\n$$\n\n");
        // A temporary letter permits closing emphasis before a Korean suffix,
        // including when the last character is punctuation or an inline code span.
        marker=token+"EMPHASIS";string boundary=marker;
        text=Regex.Replace(text,@"(?<!\*)\*\*(?!\*)(\S(?:[^\r\n]*?\S)?)\*\*(?!\*)(?=[가-힣])",m=>"**"+boundary+m.Groups[1].Value+boundary+"**");
        return Regex.Replace(text,Regex.Escape(token)+@"(\d+)END",m=>saved[Int32.Parse(m.Groups[1].Value)]);
    }
    // 2026-12-10 사용자 요청("자세한 내용은 펼쳐볼 수 있게 하고 접어놔"): 답 안의 "자세한 내용" 줄(제목·굵은 글씨·콜론 포함)부터
    // 끝까지는 접힌 상태로 두고, "자세한 내용 ▸"를 누르면 펼칩니다. 맨 끝의 해시태그 줄은 접지 않고 보이게 둡니다.
    static readonly Regex detailsHeading=new Regex(@"(?m)^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*|__)?[ \t]*자세한[ \t]*내용[ \t]*(?:\*\*|__)?[ \t]*:?[ \t]*\r?$");
    static bool SplitDetails(string text,out string main,out string details,out string tags){
        main=text;details="";tags="";
        // 코드 블록 안의 글은 건드리지 않습니다.
        var fences=new List<Tuple<int,int>>();
        foreach(Match f in Regex.Matches(text,@"(?ms)^ {0,3}(`{3,}|~{3,}).*?^ {0,3}\1[ \t]*\r?$"))fences.Add(Tuple.Create(f.Index,f.Index+f.Length));
        Match hit=null;
        foreach(Match m in detailsHeading.Matches(text)){if(!fences.Any(f=>m.Index>=f.Item1&&m.Index<f.Item2)){hit=m;break;}}
        if(hit==null)return false;
        string after=text.Substring(hit.Index+hit.Length).Trim('\r','\n');
        var tail=Regex.Match(after,@"(?:\r?\n|^)[ \t]*((?:#[^\s#][^\s]*[ \t]*){1,6})\s*$");
        if(tail.Success){tags=tail.Groups[1].Value.Trim();after=after.Substring(0,tail.Index).TrimEnd();}
        if(after.Trim().Length==0)return false;
        main=text.Substring(0,hit.Index).TrimEnd();details=after;return true;
    }
    FrameworkElement MarkdownBox(string text){
        string marker;
        string html=Markdown.ToHtml(NormalizeAnswer(text,out marker),AnswerMarkdown.Pipeline).Replace(marker,"");
        var root=XElement.Parse("<root>"+html+"</root>",LoadOptions.PreserveWhitespace);
        var doc=new FlowDocument{IsHyphenationEnabled=false,PagePadding=new Thickness(0),FontFamily=window.FontFamily,FontSize=ChatFontSize,LineHeight=ChatLineHeight,TextAlignment=TextAlignment.Left,Foreground=new SolidColorBrush(Color.FromRgb(36,36,36))};
        AddBlocks(doc.Blocks,root);
        var box=new RichTextBox(doc){Padding=new Thickness(0),IsReadOnly=true,IsDocumentEnabled=true,BorderThickness=new Thickness(0),Background=Brushes.White,VerticalScrollBarVisibility=ScrollBarVisibility.Disabled,HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};
        box.UseLayoutRounding=true;
        box.SnapsToDevicePixels=true;
        TextOptions.SetTextHintingMode(box,TextHintingMode.Fixed);
        TextOptions.SetTextFormattingMode(box,TextFormattingMode.Ideal);
        RenderOptions.SetClearTypeHint(box,ClearTypeHint.Enabled);
        TextOptions.SetTextRenderingMode(box,TextRenderingMode.ClearType);
        return box;
    }
    FrameworkElement FormattedAnswer(string text){
        try{
            string main,details,tags;
            if(!SplitDetails(text,out main,out details,out tags))return MarkdownBox(text);
            var panel=new StackPanel();
            if(main.Trim().Length>0)panel.Children.Add(MarkdownBox(main));
            var arrow=new TextBlock{Text="▸",Width=14,Foreground=new SolidColorBrush(Color.FromRgb(111,116,120))};
            var label=new TextBlock{Text="자세한 내용",FontSize=14,Foreground=new SolidColorBrush(Color.FromRgb(70,74,78))};
            var head=new StackPanel{Orientation=Orientation.Horizontal,Background=Brushes.Transparent,Cursor=System.Windows.Input.Cursors.Hand,Margin=new Thickness(0,2,0,8)};
            head.Children.Add(arrow);head.Children.Add(label);
            System.Windows.Automation.AutomationProperties.SetName(head,"자세한 내용 펼치기");
            FrameworkElement body=null;
            head.PreviewMouseLeftButtonDown+=(s,e)=>{
                // 처음 펼칠 때 만듭니다(접힌 채로 두면 그리지 않아 가볍습니다).
                // 펼칠 때 만들다 실패해도 앱이 꺼지지 않게 일반 글로 보여 줍니다(제미나이 검토 2026-12-10).
                if(body==null){try{body=MarkdownBox(details);}catch{body=Readable(details);}body.Margin=new Thickness(14,0,0,6);panel.Children.Insert(panel.Children.IndexOf(head)+1,body);}
                else body.Visibility=body.Visibility==Visibility.Visible?Visibility.Collapsed:Visibility.Visible;
                bool open=body.Visibility==Visibility.Visible;
                arrow.Text=open?"▾":"▸";System.Windows.Automation.AutomationProperties.SetName(head,open?"자세한 내용 접기":"자세한 내용 펼치기");
                e.Handled=true;
            };
            panel.Children.Add(head);
            if(tags.Length>0)panel.Children.Add(new TextBlock{Text=tags,FontSize=14,Foreground=new SolidColorBrush(Color.FromRgb(36,36,36)),Margin=new Thickness(0,0,0,6)});
            return panel;
        }catch{return Readable(text);}
    }
}
