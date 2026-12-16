using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// Standalone installation probe. No PowerShell, network, or policy changes.
static class HostTest {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 1048576, RecursionLimit = 12 };
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static byte[] ReadExact(Stream s, int size) {
        byte[] b = new byte[size]; int offset = 0;
        while (offset < size) {
            int n = s.Read(b, offset, size - offset);
            if (n <= 0) throw new EndOfStreamException("Host closed output unexpectedly");
            offset += n;
        }
        return b;
    }
    static Dictionary<string, object> Receive(Process p) {
        Stream s = p.StandardOutput.BaseStream;
        Task<Dictionary<string, object>> t = Task.Factory.StartNew(delegate {
            uint n = BitConverter.ToUInt32(ReadExact(s, 4), 0);
            if (n == 0 || n > 1048576) throw new InvalidDataException("Invalid frame length");
            return Json.Deserialize<Dictionary<string, object>>(Utf8.GetString(ReadExact(s, (int)n)));
        });
        if (!t.Wait(12000)) throw new TimeoutException("Host response timed out");
        return t.Result;
    }
    static void Send(Process p, object message) {
        byte[] b = Utf8.GetBytes(Json.Serialize(message));
        byte[] h = BitConverter.GetBytes(b.Length);
        Stream s = p.StandardInput.BaseStream;
        s.Write(h, 0, h.Length); s.Write(b, 0, b.Length); s.Flush();
    }
    static bool Has(Dictionary<string, object> r, string k, object v) {
        object actual; return r != null && r.TryGetValue(k, out actual) && object.Equals(actual, v);
    }
    static void Check(bool condition, string name) {
        if (!condition) throw new InvalidDataException(name + " failed");
        Console.WriteLine("PASS: " + name);
    }
    static int Main(string[] args) {
        Process p = null;
        try {
            if (args.Length != 1) throw new ArgumentException("Expected native host executable path");
            ProcessStartInfo si = new ProcessStartInfo(Path.GetFullPath(args[0]), "chrome-extension://nonojicdcongleimfepgdlnhongejfka/");
            si.UseShellExecute = false; si.CreateNoWindow = true;
            si.RedirectStandardInput = true; si.RedirectStandardOutput = true;
            p = Process.Start(si);
            if (p == null) throw new InvalidOperationException("Could not start host");
            Dictionary<string, object> r = Receive(p);
            Check(Has(r,"type","READY") && Has(r,"protocol",2) && Has(r,"version","0.4.1"),"native READY 0.4.1");
            Send(p,new {type="SNAPSHOT",seq=1,items=new[]{new {token="00000000-0000-0000-0000-000000000001",state="loading",detail="Pixiv Ready installation self-test",terminal=false}}});
            r=Receive(p);
            Check(Has(r,"type","APPLIED") && Has(r,"seq",1) && Has(r,"visible",true) && Has(r,"topMost",true),"visible TopMost UI applied snapshot");
            Send(p,new {type="SNAPSHOT",seq=2,items=new object[0]}); r=Receive(p);
            Check(Has(r,"type","APPLIED") && Has(r,"seq",2) && Has(r,"visible",false),"empty queue hides panel");
            Send(p,new {type="PING"}); r=Receive(p);
            Check(Has(r,"type","PONG"),"heartbeat");
            // Close the byte stream directly; do not flush the text writer into the binary protocol.
            p.StandardInput.BaseStream.Close();
            Check(p.WaitForExit(5000) && p.ExitCode==0,"host exited on pipe closure");
            return 0;
        } catch(Exception e) {
            Console.WriteLine("ERROR: native self-test: " + e.GetBaseException().Message);
            return 1;
        } finally {
            if (p != null) {
                try { if (!p.HasExited) { p.Kill(); p.WaitForExit(3000); } } catch {}
                p.Dispose();
            }
        }
    }
}
