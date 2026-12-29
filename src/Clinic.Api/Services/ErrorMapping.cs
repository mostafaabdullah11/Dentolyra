using Clinic.Infrastructure;
using Microsoft.AspNetCore.Diagnostics;
using Npgsql;

namespace Clinic.Api.Services;

/// <summary>
/// Turns known, expected failures into clear problem responses instead of a generic 500:
/// <list type="bullet">
/// <item>The database refused to change a signed or append-only record (integrity trigger) → 409.</item>
/// <item>An amount of money or stock is no longer there (balance trigger) → 409.</item>
/// <item>Email could not be sent / is not configured → 503.</item>
/// </list>
/// </summary>
public sealed class ClinicExceptionHandler(IProblemDetailsService problems, ILogger<ClinicExceptionHandler> log) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext http, Exception exception, CancellationToken ct)
    {
        int status;
        string title, detail;
        if (IsImmutableViolation(exception))
        {
            log.LogWarning("Blocked change to a protected clinical record on {Path}", http.Request.Path);
            (status, title, detail) = (409, "Record is locked", "This record is final and cannot be changed. Add a correction instead.");
        }
        else if (HasMessage(exception, BusinessTriggers.BalancePrefix))
        {
            log.LogWarning("The database refused an amount that is no longer available on {Path}", http.Request.Path);
            (status, title, detail) = (409, "The amount has changed", "Someone else recorded something for this account or batch a moment ago, so the amount is no longer available. Reload and check it.");
        }
        else if (exception is EmailDeliveryException e)
        {
            (status, title, detail) = (503, "Email unavailable",
                e.Message.Contains("not configured")
                    ? "Email delivery is not configured on this server, so no code could be sent. Please contact the clinic."
                    : "We could not send the email right now. Please try again in a few minutes.");
        }
        else return false;

        http.Response.StatusCode = status;
        return await problems.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = http,
            Exception = exception,
            ProblemDetails = { Status = status, Title = title, Detail = detail },
        });
    }

    public static bool IsImmutableViolation(Exception? ex) => HasMessage(ex, IntegrityTriggers.MessagePrefix);

    private static bool HasMessage(Exception? ex, string prefix)
    {
        for (var e = ex; e is not null; e = e.InnerException)
            if (e is PostgresException { SqlState: "P0001" } pg && pg.MessageText.StartsWith(prefix, StringComparison.Ordinal))
                return true;
        return false;
    }
}
