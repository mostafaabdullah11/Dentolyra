using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Options;
using MimeKit;

namespace Clinic.Api.Services;

/// <summary>Raised when an email that a feature depends on could not be handed to the provider. Mapped to HTTP 503.</summary>
public sealed class EmailDeliveryException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// Email provider selection (configuration only, no paid service required):
/// <c>None</c> (default: email features answer 503), <c>Smtp</c> (any SMTP relay, e.g. a university mail server),
/// or <c>Folder</c> (automated tests only, refused in Production: each message becomes a JSON file in <c>Email:Folder</c>).
/// </summary>
public sealed class EmailOptions
{
    public const string Section = "Email";
    public string Provider { get; set; } = "None";
    public string FromAddress { get; set; } = "";
    public string FromName { get; set; } = "Dental Clinic";
    /// <summary>Directory for the <c>Folder</c> provider.</summary>
    public string Folder { get; set; } = "";
    public SmtpSettings Smtp { get; set; } = new();

    public sealed class SmtpSettings
    {
        public string Host { get; set; } = "";
        public int Port { get; set; } = 587;
        /// <summary>None | StartTls | SslOnConnect. "None" is only sensible for a local relay.</summary>
        public string Security { get; set; } = "StartTls";
        public string? Username { get; set; }
        public string? Password { get; set; }
        public int TimeoutSeconds { get; set; } = 15;
    }

    /// <summary>Startup validation; returns a reason when the SMTP settings are unusable.</summary>
    public string? SmtpProblem()
    {
        if (string.IsNullOrWhiteSpace(Smtp.Host)) return "Email:Smtp:Host is required when Email:Provider is Smtp.";
        if (string.IsNullOrWhiteSpace(FromAddress) || !MailboxAddress.TryParse(FromAddress, out _)) return "Email:FromAddress must be a valid address.";
        if (Smtp.Port is < 1 or > 65535) return "Email:Smtp:Port is invalid.";
        if (Smtp.Security is not ("None" or "StartTls" or "SslOnConnect")) return "Email:Smtp:Security must be None, StartTls or SslOnConnect.";
        if (string.IsNullOrEmpty(Smtp.Username) != string.IsNullOrEmpty(Smtp.Password)) return "Set both Email:Smtp:Username and Email:Smtp:Password, or neither.";
        return null;
    }
}

/// <summary>Sends plain-text email through any SMTP server (MailKit). One connection per message; no content is logged.</summary>
public sealed class SmtpEmailSender(IOptions<EmailOptions> options, ILogger<SmtpEmailSender> log) : IEmailSender
{
    private readonly EmailOptions _o = options.Value;

    public async Task SendAsync(string to, string subject, string body)
    {
        var message = new MimeMessage();
        message.From.Add(new MailboxAddress(_o.FromName, _o.FromAddress));
        message.To.Add(MailboxAddress.Parse(to));
        message.Subject = subject;
        message.Body = new TextPart("plain") { Text = body };

        var security = _o.Smtp.Security switch
        {
            "None" => SecureSocketOptions.None,
            "SslOnConnect" => SecureSocketOptions.SslOnConnect,
            _ => SecureSocketOptions.StartTls,
        };
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(_o.Smtp.TimeoutSeconds));
        using var client = new SmtpClient { Timeout = _o.Smtp.TimeoutSeconds * 1000 };
        try
        {
            await client.ConnectAsync(_o.Smtp.Host, _o.Smtp.Port, security, timeout.Token);
            if (!string.IsNullOrEmpty(_o.Smtp.Username))
                await client.AuthenticateAsync(_o.Smtp.Username, _o.Smtp.Password ?? "", timeout.Token);
            await client.SendAsync(new MailKit.SendRequest(message), timeout.Token);
            await client.DisconnectAsync(true, timeout.Token);
        }
        catch (Exception ex) when (ex is not EmailDeliveryException)
        {
            // Log the failure type only: never the recipient, subject or body (codes are secrets).
            log.LogError("SMTP delivery failed: {Error}", ex.GetType().Name);
            throw new EmailDeliveryException("The email could not be sent.", ex);
        }
    }
}

/// <summary>
/// Automated tests only (refused in Production at startup): saves each message as a JSON file so the browser
/// tests can read one-time codes without a mail server. Written to a temporary name first, so a reader never sees half a file.
/// </summary>
public sealed class FolderEmailSender(IOptions<EmailOptions> options) : IEmailSender
{
    private readonly string _folder = Path.GetFullPath(options.Value.Folder);

    public async Task SendAsync(string to, string subject, string body)
    {
        Directory.CreateDirectory(_folder);
        var message = new EmailMessage(to, subject, body, DateTimeOffset.UtcNow);
        var name = $"{message.SentAt:yyyyMMddHHmmssfffffff}-{Guid.NewGuid():N}";
        var temp = Path.Combine(_folder, name + ".tmp");
        await File.WriteAllTextAsync(temp, System.Text.Json.JsonSerializer.Serialize(message, System.Text.Json.JsonSerializerOptions.Web));
        File.Move(temp, Path.Combine(_folder, name + ".json"));
    }
}
