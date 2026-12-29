using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using MimeKit;

namespace Clinic.Api.Tests;

/// <summary>
/// TEST DOUBLE: a minimal in-process SMTP server on 127.0.0.1 (plain text) so the real MailKit sender
/// can be exercised end-to-end without any external mail service. With <see cref="Login"/> set it asks for that sign-in, like Google.
/// </summary>
public sealed class SmtpTestServer : IDisposable
{
    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource _stop = new();
    /// <summary>What arrived, as a mail program shows it: Data is sender, subject and plain text, Html the other version.</summary>
    public ConcurrentQueue<(string From, List<string> To, string Data, string Html)> Messages { get; } = new();
    public int Port { get; }
    /// <summary>Address and password that are accepted; null = no sign-in needed. Can change while it runs (a password that was revoked).</summary>
    public (string User, string Password)? Login { get; set; }
    /// <summary>Refuses every sign-in for now, whatever the password: "too many sign-ins, try again later".</summary>
    public bool Busy { get; set; }
    /// <summary>Recipients that are refused, one by one.</summary>
    public HashSet<string> Refused { get; } = [];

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
        using var reader = new StreamReader(stream, Encoding.Latin1); // keeps every byte of the message
        await using var writer = new StreamWriter(stream, Encoding.ASCII) { NewLine = "\r\n", AutoFlush = true };
        await writer.WriteLineAsync("220 localhost test SMTP");
        string from = "";
        var to = new List<string>();
        var (signedIn, refused) = (false, false);
        while (await reader.ReadLineAsync() is { } line)
        {
            var cmd = line.ToUpperInvariant();
            if (refused && !cmd.StartsWith("QUIT")) return; // Google hangs up instead of listening to a second try
            if (cmd.StartsWith("EHLO"))
            {
                await writer.WriteLineAsync("250-localhost");
                if (Login is not null) await writer.WriteLineAsync("250-AUTH LOGIN PLAIN XOAUTH2 PLAIN-CLIENTTOKEN OAUTHBEARER XOAUTH");
                await writer.WriteLineAsync("250 8BITMIME");
            }
            else if (cmd.StartsWith("AUTH PLAIN "))
            {
                var given = Encoding.UTF8.GetString(Convert.FromBase64String(line[11..].Trim())).Split('\0');
                signedIn = !Busy && Login is { } l && given[^2] == l.User && given[^1] == l.Password;
                refused = !signedIn;
                await writer.WriteLineAsync(signedIn ? "235 2.7.0 Accepted" : Busy ? "454 4.7.0 Too many login attempts, please try again later." : "535 5.7.8 Username and Password not accepted");
            }
            else if (Login is not null && !signedIn && !cmd.StartsWith("QUIT")) await writer.WriteLineAsync("530 5.7.0 Authentication Required");
            else if (cmd.StartsWith("HELO")) await writer.WriteLineAsync("250 localhost");
            else if (cmd.StartsWith("MAIL FROM:")) { from = line[10..].Trim(); to.Clear(); await writer.WriteLineAsync("250 OK"); }
            else if (cmd.StartsWith("RCPT TO:"))
            {
                var address = line[8..].Trim().Trim('<', '>');
                if (Refused.Contains(address)) { await writer.WriteLineAsync("550 5.1.1 No such user"); continue; }
                to.Add(address);
                await writer.WriteLineAsync("250 OK");
            }
            else if (cmd == "DATA")
            {
                await writer.WriteLineAsync("354 End data with <CR><LF>.<CR><LF>");
                var data = new StringBuilder();
                while (await reader.ReadLineAsync() is { } d && d != ".") data.AppendLine(d.StartsWith("..") ? d[1..] : d);
                var message = await MimeMessage.LoadAsync(new MemoryStream(Encoding.Latin1.GetBytes(data.ToString())));
                Messages.Enqueue((from, [.. to], $"From: {message.From}\nSubject: {message.Subject}\n\n{message.TextBody}", message.HtmlBody ?? ""));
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
