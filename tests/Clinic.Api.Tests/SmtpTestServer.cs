using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace Clinic.Api.Tests;

/// <summary>
/// TEST DOUBLE: a minimal in-process SMTP server on 127.0.0.1 (plain, no auth) so the real MailKit sender
/// can be exercised end-to-end without any external mail service.
/// </summary>
public sealed class SmtpTestServer : IDisposable
{
    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource _stop = new();
    public ConcurrentQueue<(string From, List<string> To, string Data)> Messages { get; } = new();
    public int Port { get; }

    public SmtpTestServer()
    {
        _listener.Start();
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _ = Task.Run(AcceptLoop);
    }

    private async Task AcceptLoop()
    {
        while (!_stop.IsCancellationRequested)
        {
            TcpClient client;
            try { client = await _listener.AcceptTcpClientAsync(_stop.Token); } catch { return; }
            _ = Task.Run(() => Handle(client));
        }
    }

    private async Task Handle(TcpClient client)
    {
        using var _ = client;
        using var stream = client.GetStream();
        using var reader = new StreamReader(stream, Encoding.ASCII);
        await using var writer = new StreamWriter(stream, Encoding.ASCII) { NewLine = "\r\n", AutoFlush = true };
        await writer.WriteLineAsync("220 localhost test SMTP");
        string from = "";
        var to = new List<string>();
        while (await reader.ReadLineAsync() is { } line)
        {
            var cmd = line.ToUpperInvariant();
            if (cmd.StartsWith("EHLO")) { await writer.WriteLineAsync("250-localhost"); await writer.WriteLineAsync("250 8BITMIME"); }
            else if (cmd.StartsWith("HELO")) await writer.WriteLineAsync("250 localhost");
            else if (cmd.StartsWith("MAIL FROM:")) { from = line[10..].Trim(); to.Clear(); await writer.WriteLineAsync("250 OK"); }
            else if (cmd.StartsWith("RCPT TO:")) { to.Add(line[8..].Trim().Trim('<', '>')); await writer.WriteLineAsync("250 OK"); }
            else if (cmd == "DATA")
            {
                await writer.WriteLineAsync("354 End data with <CR><LF>.<CR><LF>");
                var data = new StringBuilder();
                while (await reader.ReadLineAsync() is { } d && d != ".") data.AppendLine(d.StartsWith("..") ? d[1..] : d);
                Messages.Enqueue((from, [.. to], data.ToString()));
                await writer.WriteLineAsync("250 OK queued");
            }
            else if (cmd == "QUIT") { await writer.WriteLineAsync("221 Bye"); return; }
            else await writer.WriteLineAsync("250 OK"); // RSET, NOOP
        }
    }

    public void Dispose()
    {
        _stop.Cancel();
        _listener.Stop();
    }
}
