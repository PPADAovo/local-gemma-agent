using System;
using System.Linq;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Automation;

partial class DesktopChat {
    TextBlock ProfileHeading(string text){
        return new TextBlock{Text=text,FontSize=14,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,32,0,15)};
    }
    void AddInsight(StackPanel page,string label,string value){
        var row=new DockPanel{Margin=new Thickness(0,8,0,8)};
        var v=new TextBlock{Text=value};DockPanel.SetDock(v,Dock.Right);row.Children.Add(v);
        row.Children.Add(new TextBlock{Text=label,Foreground=Brushes.DimGray});page.Children.Add(row);
    }
    // 같은 화면에서 "7,578만 3,297"과 "7,578.3만"이 섞이지 않게 한 가지로 적습니다.
    static string TokenCount(long n){return KoreanAmount(n);}
    // AI 회의실이 쓴 토큰(기억\토큰\회의실\*.jsonl, room-token-usage.mjs가 씀). 2026-12-23
    // CLI와 API는 서비스가 알려 준 값이고, 앱·웹은 글자 수로 어림한 값입니다.
    sealed class RoomTokens {
        public long Input,Output,Cached,Peak;
        public int Estimated;
        public DateTime First=DateTime.MaxValue;
        public readonly SortedDictionary<DateTime,long> Days=new SortedDictionary<DateTime,long>();
        public readonly Dictionary<string,long> Tokens=new Dictionary<string,long>();
        public readonly Dictionary<string,int> Requests=new Dictionary<string,int>();
        public long Total{get{return Input+Output;}}
        public static RoomTokens Read(string dir){
            var sum=new RoomTokens();
            if(!System.IO.Directory.Exists(dir))return sum;
            var parser=new System.Web.Script.Serialization.JavaScriptSerializer();
            foreach(var file in System.IO.Directory.GetFiles(dir,"*.jsonl"))
            // 회의가 끝나며 쓰는 중이어도 읽을 수 있게 엽니다.
            using(var stream=new System.IO.FileStream(file,System.IO.FileMode.Open,System.IO.FileAccess.Read,System.IO.FileShare.ReadWrite|System.IO.FileShare.Delete))
            using(var reader=new System.IO.StreamReader(stream,System.Text.Encoding.UTF8)){
                string line;
                while((line=reader.ReadLine())!=null){
                    try{sum.Add(parser.Deserialize<Dictionary<string,object>>(line));}
                    // 깨진 줄 하나 때문에 나머지 기록까지 못 보게 하지 않습니다.
                    catch(ArgumentException){}catch(InvalidOperationException){}catch(FormatException){}catch(InvalidCastException){}
                    catch(KeyNotFoundException){}catch(OverflowException){}
                }
            }
            return sum;
        }
        void Add(Dictionary<string,object> row){
            if(row==null)return;
            long input=Convert.ToInt64(row["input"]),output=Convert.ToInt64(row["output"]),cached=row.ContainsKey("cached")?Convert.ToInt64(row["cached"]):0;
            var day=DateTimeOffset.Parse((string)row["date"],System.Globalization.CultureInfo.InvariantCulture).LocalDateTime.Date;
            string service=Convert.ToString(row["service"]);
            if(input<0||output<0||cached<0||service=="")return;
            Input+=input;Output+=output;Cached+=Math.Min(cached,input);Peak=Math.Max(Peak,input+output);
            if(day<First)First=day;
            if(row.ContainsKey("estimated")&&Equals(row["estimated"],true))Estimated++;
            long value;Days.TryGetValue(day,out value);Days[day]=value+input+output;
            Tokens.TryGetValue(service,out value);Tokens[service]=value+input+output;
            int count;Requests.TryGetValue(service,out count);Requests[service]=count+1;
        }
    }
    void AddRoomTokens(StackPanel page,RoomTokens room){
        var body=new StackPanel();
        var head=new DockPanel{Margin=new Thickness(0,0,0,room.Total==0?4:10)};
        var total=ReviewText(room.Total==0?"":TokenCount(room.Total)+" 토큰",14,"#243448",true);
        DockPanel.SetDock(total,Dock.Right);head.Children.Add(total);
        head.Children.Add(ReviewText("AI 회의실",14,"#243448",true));body.Children.Add(head);
        foreach(var entry in room.Tokens.OrderByDescending(p=>p.Value)){
            int service=Array.IndexOf(roomNames,entry.Key);
            var row=new DockPanel{Margin=new Thickness(0,0,0,4)};
            string amount=TokenCount(entry.Value)+" · 요청 "+room.Requests[entry.Key].ToString("N0")+"건";
            var value=ReviewText(amount,12,"#526174");DockPanel.SetDock(value,Dock.Right);row.Children.Add(value);
            row.Children.Add(ReviewText(entry.Key,13,service<0?"#526174":roomAccent[service],true));body.Children.Add(row);
            // 작은 몫도 보이게 최소 폭을 둡니다.
            double share=Math.Max(.012,(double)entry.Value/room.Total);
            var bar=new Grid{Height=6,Margin=new Thickness(0,0,0,11)};
            bar.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(share,GridUnitType.Star)});
            bar.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(Math.Max(0,1-share),GridUnitType.Star)});
            var track=new Border{Background=ReviewInk("#EDF0F4"),CornerRadius=new CornerRadius(3)};Grid.SetColumnSpan(track,2);bar.Children.Add(track);
            bar.Children.Add(new Border{Background=ReviewInk(service<0?"#8A97A8":roomAccent[service]),CornerRadius=new CornerRadius(3)});
            AutomationProperties.SetName(bar,entry.Key+" "+amount);
            body.Children.Add(bar);
        }
        string note=room.Total==0?"다음 회의부터 기록합니다.":"입력 "+KoreanAmount(room.Input)+" (이 중 재사용 "+KoreanAmount(room.Cached)+") · 출력 "+KoreanAmount(room.Output)+
            "\n"+room.First.ToString("yyyy.MM.dd")+"부터 집계"+(room.Estimated==0?"":" · 앱·웹 답변 "+room.Estimated.ToString("N0")+"건은 글자 수로 어림한 값");
        var detail=ReviewText(note,12,"#526174");detail.TextWrapping=TextWrapping.Wrap;detail.LineHeight=19;body.Children.Add(detail);
        page.Children.Add(new Border{Child=body,CornerRadius=new CornerRadius(14),BorderThickness=new Thickness(1),BorderBrush=Brushes.Gainsboro,
            Padding=new Thickness(18,15,18,14),Margin=new Thickness(0,8,0,4)});
    }
    void AddActivityCalendar(StackPanel parent,SortedDictionary<DateTime,long> days,SortedDictionary<DateTime,long> roomDays=null){
        var header=new DockPanel{Margin=new Thickness(0,20,0,12)};
        var modes=new StackPanel{Orientation=Orientation.Horizontal};DockPanel.SetDock(modes,Dock.Right);header.Children.Add(modes);
        header.Children.Add(new TextBlock{Text="토큰 활동",VerticalAlignment=VerticalAlignment.Center,FontWeight=FontWeights.SemiBold});parent.Children.Add(header);
        var heat=new UniformGrid{Columns=52,Rows=7};parent.Children.Add(heat);
        var months=new Grid{Margin=new Thickness(0,6,0,0)};parent.Children.Add(months);
        DateTime today=DateTime.Today, first=today.AddDays(-((int)today.DayOfWeek+51*7));
        for(int c=0;c<52;c++)months.ColumnDefinitions.Add(new ColumnDefinition());
        for(int c=0;c<52;c++){
            var end=first.AddDays(c*7+6);
            if(end.Day>7||end>today.AddDays(6))continue;
            var m=new TextBlock{Text=end.Month+"월",FontSize=11,Foreground=Brushes.Gray};
            Grid.SetColumn(m,c);Grid.SetColumnSpan(m,Math.Min(4,52-c));months.Children.Add(m);
        }
        var palette=new[]{"#F3F3F3","#FFF0CA","#FFD780","#FFB83D","#ED8B16","#B95A07"}.Select(s=>new SolidColorBrush((Color)ColorConverter.ConvertFromString(s))).ToArray();
        Action<string> paint=mode=>{
            foreach(Button b in modes.Children){bool selected=(string)b.Content==mode;b.FontWeight=selected?FontWeights.SemiBold:FontWeights.Normal;b.Foreground=selected?Brushes.Black:Brushes.DimGray;AutomationProperties.SetItemStatus(b,selected?"선택됨":"");}
            heat.Children.Clear();
            Func<SortedDictionary<DateTime,long>,long[]> series=source=>{
                var points=new long[364];
                long total=source.Where(p=>p.Key<first).Sum(p=>p.Value);
                for(int n=0;n<364;n++){long v;source.TryGetValue(first.AddDays(n),out v);total+=v;points[n]=mode=="누적"?total:v;}
                if(mode=="주간")for(int n=0;n<364;n+=7){long week=points.Skip(n).Take(7).Sum();for(int j=n;j<n+7;j++)points[j]=week;}
                return points;
            };
            var values=series(days);
            var meetings=roomDays==null||roomDays.Count==0?null:series(roomDays);
            var max=Math.Max(1,values.Max());
            for(int r=0;r<7;r++)for(int c=0;c<52;c++){
                int n=c*7+r;var date=first.AddDays(n);long value=values[n];bool future=date>today;
                var tile=new Border{Height=11,Margin=new Thickness(1.4),CornerRadius=new CornerRadius(3),Background=future?Brushes.Transparent:palette[value==0?0:1+(int)(4*Math.Sqrt((double)value/max))]};
                heat.Children.Add(tile);if(future)continue;
                var weekStart=first.AddDays(c*7);string period=mode=="주간"?weekStart.ToString("M월 d일")+" – "+weekStart.AddDays(6).ToString("M월 d일"):date.ToString("M월 d일")+(mode=="누적"?"까지":"");
                var text=period+"\n"+TokenCount(value)+" 토큰"+(meetings==null||meetings[n]==0?"":"\n내 PC "+TokenCount(value-meetings[n])+" · 회의실 "+TokenCount(meetings[n]));
                var tip=new ToolTip{Background=Brushes.Transparent,BorderThickness=new Thickness(0),Padding=new Thickness(0),Placement=PlacementMode.Mouse,Content=new Border{CornerRadius=new CornerRadius(14),Padding=new Thickness(12,6,12,6),Background=new SolidColorBrush(Color.FromRgb(25,27,29)),Child=new TextBlock{Text=text,TextAlignment=TextAlignment.Center,Foreground=Brushes.White,FontSize=12}}};
                tile.ToolTip=tip;AutomationProperties.SetName(tile,period+" "+value.ToString("N0")+" 토큰");ToolTipService.SetInitialShowDelay(tile,100);ToolTipService.SetBetweenShowDelay(tile,0);
            }
        };
        foreach(string mode in new[]{"일별","주간","누적"}){var b=RailButton(mode,()=>paint(mode));b.Padding=new Thickness(5,0,2,0);modes.Children.Add(b);}paint("일별");
    }
}
