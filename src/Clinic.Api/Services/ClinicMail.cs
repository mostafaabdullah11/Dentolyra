using System.Text;
using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Clinic.Api.Services;

/// <summary>
/// The clinic's own Gmail address, connected in the app by the clinical lead (System page) with a Google app password. Used when
/// the server's configuration names no email provider. The password is sealed in the database with a key that is not in it, so
/// connecting, changing and disconnecting need no restart and no file on the server.
/// </summary>
public sealed class ClinicMail(FileVault vault, IOptions<EmailOptions> options, ILogger<ClinicMail> log) : IEmailSender
{
    private sealed record Mailbox(string Address, string Password, string Sealed);
    private readonly EmailOptions _o = options.Value;
    private volatile Mailbox? _box;
    private volatile string? _problem;

    public bool IsConfigured => _box is not null;
    /// <summary>Why the connected address does not work at the moment; null when it does, or when there is none.</summary>
    public string? Problem => _problem;

    /// <summary>Reads what is connected. Called at start and regularly after that, so every instance of the API follows a change.</summary>
    public async Task LoadAsync(ClinicDbContext db, CancellationToken ct = default)
    {
        var row = await db.MailAccounts.AsNoTracking().SingleOrDefaultAsync(ct);
        if (row is not null && _box?.Sealed == row.SealedPassword && _box.Address == row.Address) return;
        (_box, _problem) = (null, null);
        if (row is null) return;
        try { _box = new(row.Address, Encoding.UTF8.GetString(vault.OpenSecret(row.Id, row.SealedPassword)), row.SealedPassword); }
        catch (VaultIntegrityException) { _problem = "The saved app password cannot be opened with this server's encryption key. Connect the address again."; }
    }

    /// <summary>
    /// Signs in and sends one message from the address to itself, so nothing is saved that does not work.
    /// Throws <see cref="EmailDeliveryException"/> with the reason.
    /// </summary>
    public Task TryAsync(string address, string appPassword)
    {
        var (subject, body) = Letters.Test();
        return SmtpMail.SendAsync(Server(address, appPassword), _o.FromName, address, address, subject, body, log);
    }

    /// <summary>The same test with what is connected now.</summary>
    public Task TestAsync() => WatchedAsync(box => TryAsync(box.Address, box.Password));

    /// <summary>The names reserved for examples and tests (RFC 2606): real mail to them only comes back as an error.</summary>
    public bool CanReach(string address)
    {
        var domain = address[(address.LastIndexOf('@') + 1)..].TrimEnd('.').ToLowerInvariant();
        return !(domain is "example.com" or "example.net" or "example.org" || new[] { "test", "example", "invalid", "localhost" }.Contains(domain[(domain.LastIndexOf('.') + 1)..]));
    }

    public Task SendAsync(string to, string subject, string body) => IsConfigured && !CanReach(to) ? Task.CompletedTask
        : WatchedAsync(box => SmtpMail.SendAsync(Server(box.Address, box.Password), _o.FromName, box.Address, to, subject, body, log));

    /// <summary>Remembers why the mailbox stopped working, so the clinical lead is told instead of patients finding out.</summary>
    private async Task WatchedAsync(Func<Mailbox, Task> send)
    {
        var box = _box ?? throw new EmailDeliveryException("Email delivery is not configured on this server.");
        try
        {
            await send(box);
            _problem = null;
        }
        catch (EmailDeliveryException ex) when (ex.Failure != EmailFailure.Message)
        {
            _problem = ex.Failure == EmailFailure.SignIn
                ? "Google no longer accepts the saved app password. This happens when the Google password is changed. Create a new app password and connect the address again."
                : "Google's mail server could not be reached, or it is busy. Check the internet connection; waiting emails go out as soon as it works again.";
            throw;
        }
    }

    private EmailOptions.SmtpSettings Server(string address, string appPassword) => new()
    {
        Host = _o.Gmail.Host, Port = _o.Gmail.Port, Security = _o.Gmail.Security, TimeoutSeconds = _o.Gmail.TimeoutSeconds, Username = address, Password = appPassword,
    };
}
