using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// Chrome Native Messaging: UTF-8 JSON framed by a 32-bit little-endian length.
// Only fixed status messages and token-scoped UI actions. No network, shell or URL API.
public sealed class Item {
    public string token { get; set; }
    public string state { get; set; }
    public string detail { get; set; }
    public bool terminal { get; set; }
}
public sealed class Wire {
    public string type { get; set; }
    public List<Item> items { get; set; }
    public bool ok { get; set; }
    public int seq { get; set; }
    public string requestId { get; set; }
}
public static class Protocol {
    static readonly Stream input=Console.OpenStandardInput(), output=Console.OpenStandardOutput();
    static readonly UTF8Encoding utf8=new UTF8Encoding(false,true);
    static readonly JavaScriptSerializer readerJson=new JavaScriptSerializer { MaxJsonLength=1048576, RecursionLimit=12 };
    static readonly JavaScriptSerializer writerJson=new JavaScriptSerializer { MaxJsonLength=1048576, RecursionLimit=12 };
    static readonly object writeLock=new object();
    public static void Log(string value){try{string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PixivReady");Directory.CreateDirectory(dir);string path=Path.Combine(dir,"panel-v041.log");if(File.Exists(path)&&new FileInfo(path).Length>65536)File.Delete(path);File.AppendAllText(path,DateTime.UtcNow.ToString("o")+" "+value+Environment.NewLine,Encoding.UTF8);}catch{}}
    public static bool ReadExact(Stream s, byte[] b, bool allowEof) {
        int p=0;
        while(p<b.Length) { int n=s.Read(b,p,b.Length-p); if(n==0) {if(p==0 && allowEof)return false;throw new EndOfStreamException();} p+=n; }
        return true;
    }
    public static Wire Read() {
        byte[] h=new byte[4]; if(!ReadExact(input,h,true))return null;
        uint n=(uint)h[0]|((uint)h[1]<<8)|((uint)h[2]<<16)|((uint)h[3]<<24);
        if(n==0||n>1048576)throw new InvalidDataException("Invalid message length");
        byte[] data=new byte[(int)n]; ReadExact(input,data,false);
        return readerJson.Deserialize<Wire>(utf8.GetString(data));
    }
    public static void Send(object message) {
        lock(writeLock) {
            byte[] b=utf8.GetBytes(writerJson.Serialize(message));
            if(b.Length==0||b.Length>1048576)throw new InvalidDataException();
            uint n=(uint)b.Length;byte[] h={(byte)n,(byte)(n>>8),(byte)(n>>16),(byte)(n>>24)};
            output.Write(h,0,4);output.Write(b,0,b.Length);output.Flush();
        }
    }
}
public sealed class Panel : Form {
    static readonly Color Bg=Color.FromArgb(23,35,46), TextFg=Color.FromArgb(241,247,252), Accent=Color.FromArgb(181,228,255);
    readonly Label title=new Label(), detail=new Label(), hint=new Label(), count=new Label();
    readonly Button open=new Button(), confirm=new Button(), cancel=new Button(), prev=new Button(), next=new Button(), exit=new Button();
    string pending=null; DateTime pendingAt; string resultText=null;
    readonly System.Windows.Forms.Timer uiTimer=new System.Windows.Forms.Timer();
    readonly TableLayoutPanel layout=new TableLayoutPanel();
    readonly FlowLayoutPanel actions=new FlowLayoutPanel(), nav=new FlowLayoutPanel();
    List<Item> items=new List<Item>(); string selected=null;
    bool dragging=false, ending=false; Point dragStart, windowStart; Control captured;
    readonly string positionPath=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PixivReady","panel-position.txt");
    protected override bool ShowWithoutActivation {get{return true;}}
    protected override CreateParams CreateParams { get { CreateParams cp=base.CreateParams;cp.ExStyle|=0x00000080;return cp; } } // WS_EX_TOOLWINDOW
    public Panel() {
        Text="Pixiv Ready"; FormBorderStyle=FormBorderStyle.None; TopMost=true; ShowInTaskbar=false;
        StartPosition=FormStartPosition.Manual; AutoScaleMode=AutoScaleMode.Font; Font=new Font("Microsoft YaHei UI",10F);
        BackColor=Bg; ForeColor=TextFg; ClientSize=new Size(420,244); Padding=new Padding(12);
        layout.Dock=DockStyle.Fill;layout.ColumnCount=1;layout.RowCount=5;layout.Margin=new Padding(0);layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,32));layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,44));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,36));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,25));
        ConfigureLabel(title);title.Font=new Font(Font.FontFamily,12F,FontStyle.Bold);title.ForeColor=Accent;
        ConfigureLabel(detail);ConfigureLabel(hint);hint.ForeColor=Color.FromArgb(181,201,216);hint.Font=new Font(Font.FontFamily,9F);ConfigureLabel(count);count.AutoSize=true;count.Margin=new Padding(8,8,8,0);
        actions.Dock=DockStyle.Fill;actions.Margin=new Padding(0);actions.WrapContents=false;nav.Dock=DockStyle.Fill;nav.Margin=new Padding(0);nav.WrapContents=false;
        ConfigureButton(open,"立即打开",108,delegate{Act("OPEN");});ConfigureButton(confirm,"已完成（确认）",145,delegate{Act("ACK");});ConfigureButton(cancel,"取消加载",105,delegate{Act("CANCEL");});
        ConfigureButton(prev,"上一条",75,delegate{MoveSelection(-1);});ConfigureButton(next,"下一条",75,delegate{MoveSelection(1);});ConfigureButton(exit,"退出面板",90,delegate{RequestExit();});
        prev.Height=30;next.Height=30;actions.Controls.AddRange(new Control[]{open,cancel,confirm});nav.Controls.AddRange(new Control[]{prev,count,next,exit});
        layout.Controls.Add(title,0,0);layout.Controls.Add(detail,0,1);layout.Controls.Add(actions,0,2);layout.Controls.Add(nav,0,3);layout.Controls.Add(hint,0,4);Controls.Add(layout);
        AttachDrag(this); FormClosing+=delegate(object sender,FormClosingEventArgs e){if(!ending&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;RequestExit();}};
        uiTimer.Interval=500;uiTimer.Tick+=delegate{if(pending!=null&&(DateTime.UtcNow-pendingAt).TotalSeconds>=8){pending=null;resultText="操作回执超时；请检查扩展菜单或重试。";Render();}};uiTimer.Start();
        RestorePosition();
    }
    void ConfigureLabel(Label l){l.Dock=DockStyle.Fill;l.Margin=new Padding(2,1,2,1);l.AutoEllipsis=true;l.TextAlign=ContentAlignment.MiddleLeft;}
    void ConfigureButton(Button b,string text,int width,EventHandler action){b.Text=text;b.Size=new Size(width,36);b.Margin=new Padding(2);b.FlatStyle=FlatStyle.Flat;b.FlatAppearance.BorderColor=Color.FromArgb(101,133,154);b.BackColor=Color.FromArgb(40,70,91);b.ForeColor=Color.White;b.UseVisualStyleBackColor=false;b.Click+=action;}
    void AttachDrag(Control c){
        if(c is Button)return;
        c.Cursor=Cursors.SizeAll;c.MouseDown+=DragDown;c.MouseMove+=DragMove;c.MouseUp+=DragUp;c.MouseCaptureChanged+=delegate{if(dragging&&captured!=null&&!captured.Capture)EndDrag();};
        foreach(Control child in c.Controls)AttachDrag(child);
    }
    void DragDown(object sender,MouseEventArgs e){if(e.Button!=MouseButtons.Left)return;dragging=true;dragStart=System.Windows.Forms.Cursor.Position;windowStart=Location;captured=(Control)sender;captured.Capture=true;}
    void DragMove(object sender,MouseEventArgs e){if(!dragging)return;Point p=System.Windows.Forms.Cursor.Position;Location=new Point(windowStart.X+p.X-dragStart.X,windowStart.Y+p.Y-dragStart.Y);}
    void DragUp(object sender,MouseEventArgs e){if(e.Button==MouseButtons.Left&&dragging)EndDrag();}
    void EndDrag(){dragging=false;Control c=captured;captured=null;if(c!=null)c.Capture=false;Location=Clamp(Location);SavePosition();}
    Point Clamp(Point p){Rectangle r=Screen.FromRectangle(new Rectangle(p,Size)).WorkingArea;return new Point(Math.Max(r.Left,Math.Min(p.X,r.Right-Width)),Math.Max(r.Top,Math.Min(p.Y,r.Bottom-Height)));}
    void RestorePosition(){Rectangle a=Screen.PrimaryScreen.WorkingArea;Point p=new Point(a.Right-Width-20,a.Bottom-Height-20);try{string[] v=File.ReadAllText(positionPath).Split(',');int x,y;if(v.Length==2&&int.TryParse(v[0],out x)&&int.TryParse(v[1],out y))p=new Point(x,y);}catch{}Location=Clamp(p);}
    void SavePosition(){try{Directory.CreateDirectory(Path.GetDirectoryName(positionPath));File.WriteAllText(positionPath,Left+","+Top,Encoding.ASCII);}catch{}}
    int Index(){return items.FindIndex(delegate(Item i){return i.token==selected;});}
    Item Selected(){int n=Index();return n<0?null:items[n];}
    void MoveSelection(int offset){int n=Index()+offset;if(n>=0&&n<items.Count){selected=items[n].token;Render();}}
    void RequestExit(){
        if(MessageBox.Show("退出悬浮面板，任务仍保留。可从 Chrome 扩展菜单重新连接。","Pixiv Ready",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
        ThreadPool.QueueUserWorkItem(delegate{try{Protocol.Send(new {type="EXIT"});}catch{}finally{Thread.Sleep(1500);Environment.Exit(0);}});
        resultText="正在退出…";Render();
    }
    void Act(string action){Item i=Selected();if(i==null||pending!=null)return;if(action=="ACK"&&!i.terminal||action=="CANCEL"&&i.terminal)return;
        string id=Guid.NewGuid().ToString();string token=i.token;pending=id;pendingAt=DateTime.UtcNow;resultText="正在处理操作…";Render();
        ThreadPool.QueueUserWorkItem(delegate{try{Protocol.Send(new {type="ACTION",action=action,token=token,requestId=id});}catch{Protocol.Log("ACTION pipe failure");try{BeginInvoke((MethodInvoker)delegate{if(pending==id){pending=null;resultText="通信中断；任务仍由扩展保存。";Render();}});}catch{}}});
    }
    public void Receive(Wire w){
        if(w==null)return;
        if(w.type=="RESULT"){if(pending==w.requestId&&pending!=null){pending=null;resultText=w.ok?"操作已处理。":"操作失败：目标可能已关闭或改变。";Render();}return;}
        if(w.type=="PING"){Reply(new {type="PONG"});return;}
        if(w.type!="SNAPSHOT"||w.items==null)return;
        List<Item> valid=new List<Item>();HashSet<string> tokens=new HashSet<string>();
        foreach(Item i in w.items){Guid id;if(i==null||!Guid.TryParse(i.token,out id)||!tokens.Add(i.token))continue;if(i.state!="loading"&&i.state!="completed"&&i.state!="timeout"&&i.state!="cancelled"&&i.state!="closed")continue;if(i.terminal!=(i.state!="loading"))continue;i.detail=i.detail??"";if(i.detail.Length>240)i.detail=i.detail.Substring(0,240);valid.Add(i);}
        items=valid;if(Index()<0)selected=items.Count>0?items[0].token:null;Render();Reply(new {type="APPLIED",seq=w.seq,visible=Visible,topMost=TopMost});
    }
    void Reply(object message){ThreadPool.QueueUserWorkItem(delegate{try{Protocol.Send(message);}catch{Protocol.Log("reply pipe failure");}});}
    void Render(){
        Item i=Selected();if(i==null){if(Visible)Hide();return;}
        title.Text=i.state=="completed"?"Pixiv Ready · 已完成预加载":i.terminal?"Pixiv Ready · 未完成预加载":"Pixiv Ready · 后台准备";
        title.ForeColor=i.state=="completed"?Color.FromArgb(121,220,158):i.terminal?Color.FromArgb(255,200,137):Accent;
        detail.Text=i.detail;open.Text=i.state=="completed"?"打开作品":"立即打开";open.Enabled=pending==null&&i.state!="closed"&&i.state!="cancelled";
        cancel.Visible=!i.terminal;confirm.Visible=i.terminal;cancel.Enabled=confirm.Enabled=pending==null;confirm.Text=i.state=="completed"?"已完成（确认）":"确认此状态";
        int n=Index();count.Text=(n+1)+" / "+items.Count;prev.Enabled=n>0;next.Enabled=n+1<items.Count;
        hint.Text=resultText??(i.terminal?"手动确认才清除；拖动非按钮区域移动。":"置顶显示；拖动非按钮区域移动。");
        if(!Visible){Location=Clamp(Location);Show();}TopMost=true;
    }
    public void End(){ending=true;uiTimer.Stop();Application.ExitThread();}
}
static class Program {
    [STAThread] static void Main(string[] args){
        // The manifest also restricts allowed_origins. Reject direct calls from other origins.
        if(args.Length==0||args[0]!="chrome-extension://nonojicdcongleimfepgdlnhongejfka/")return;
        Protocol.Log("host starting 0.4.1");
        try{Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        using(Panel p=new Panel()){
            IntPtr handle=p.Handle;
            // Reader and watchdog are independent of the UI thread; EOF is a hard exit.
            long last=DateTime.UtcNow.Ticks;
            Thread reader=new Thread(delegate(){try{Wire w;while((w=Protocol.Read())!=null){Interlocked.Exchange(ref last,DateTime.UtcNow.Ticks);Wire copy=w;p.BeginInvoke((MethodInvoker)delegate{p.Receive(copy);});}}catch(Exception e){Protocol.Log("reader "+e.GetType().Name);}finally{Protocol.Log("pipe ended");Environment.Exit(0);}});reader.IsBackground=true;
            Thread watchdog=new Thread(delegate(){while(true){Thread.Sleep(2000);if(DateTime.UtcNow.Ticks-Interlocked.Read(ref last)>TimeSpan.FromSeconds(95).Ticks){Protocol.Log("heartbeat timeout");Environment.Exit(2);}}});watchdog.IsBackground=true;
            // Start listening only once the UI message loop is running.
            EventHandler idle=null;idle=delegate{Application.Idle-=idle;try{Protocol.Send(new {type="READY",protocol=2,version="0.4.1"});reader.Start();watchdog.Start();}catch(Exception e){Protocol.Log("READY "+e.GetType().Name);p.End();}};Application.Idle+=idle;
            Application.Run();
        }}catch(Exception e){Protocol.Log("startup "+e.GetType().Name);}
    }
}
