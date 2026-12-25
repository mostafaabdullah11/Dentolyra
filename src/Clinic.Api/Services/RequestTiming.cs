using System.Collections.Concurrent;
using System.Diagnostics;

namespace Clinic.Api.Services;

/// <summary>
/// Lightweight, in-process latency monitoring for the API (added to watch the intermittent "Opening visit…" delay).
/// Records per-endpoint durations by route template (never the raw path, query or body, so no identifiers are kept),
/// keeps the latest slow requests, and adds a standard <c>Server-Timing</c> header so browser tools and end-to-end
/// tests can measure server time separately from network and rendering time. Data lives only in memory and resets
/// when the API restarts.
/// </summary>
public sealed class RequestTimings
{
    public const int SlowMs = 1000;
    const int Samples = 200, SlowKept = 50;

    sealed class Route
    {
        public readonly object Gate = new();
        public readonly double[] Ring = new double[Samples];
        public int Next, Filled;
        public long Count, Slow, Errors;
        public double Max, Sum;
        public readonly long[] Buckets = new long[BucketMs.Length];
        public readonly long[] Classes = new long[6]; // by first digit of the status
    }

    /// <summary>Upper bounds of the latency histogram for the monitoring system.</summary>
    static readonly double[] BucketMs = [50, 100, 250, 500, 1000, 2500, 5000, 10000];

    public sealed record SlowRequest(DateTimeOffset At, string Method, string Route, int Status, double Ms);

    readonly ConcurrentDictionary<string, Route> routes = new();
    readonly ConcurrentQueue<SlowRequest> slow = new();
    public DateTimeOffset Since { get; } = DateTimeOffset.UtcNow;

    public void Record(string method, string route, int status, double ms, DateTimeOffset at)
    {
        var r = routes.GetOrAdd($"{method} {route}", _ => new Route());
        lock (r.Gate)
        {
            r.Ring[r.Next] = ms;
            r.Next = (r.Next + 1) % Samples;
            r.Filled = Math.Min(r.Filled + 1, Samples);
            r.Count++;
            if (status >= 500) r.Errors++;
            r.Sum += ms;
            r.Classes[Math.Clamp(status / 100, 0, 5)]++;
            for (var i = 0; i < BucketMs.Length; i++) if (ms <= BucketMs[i]) r.Buckets[i]++;
            if (ms > r.Max) r.Max = ms;
            if (ms >= SlowMs) r.Slow++;
        }
        if (ms >= SlowMs)
        {
            slow.Enqueue(new SlowRequest(at, method, route, status, Math.Round(ms)));
            while (slow.Count > SlowKept && slow.TryDequeue(out _)) { }
        }
    }

    public object Snapshot(int top = 15) => new
    {
        since = Since,
        slowThresholdMs = SlowMs,
        routes = routes.Select(kv =>
        {
            double[] sample; long count, slowCount, errors; double max;
            lock (kv.Value.Gate)
            {
                sample = kv.Value.Ring.Take(kv.Value.Filled).ToArray();
                count = kv.Value.Count; slowCount = kv.Value.Slow; errors = kv.Value.Errors; max = kv.Value.Max;
            }
            Array.Sort(sample);
            return new { route = kv.Key, count, p50 = Pct(sample, 0.50), p95 = Pct(sample, 0.95), max = Math.Round(max), slow = slowCount, errors };
        }).OrderByDescending(r => r.p95).Take(top).ToList(),
        recentSlow = slow.Reverse().Take(20).ToList(),
    };

    /// <summary>Request counts and latency by route template, in the Prometheus text format. No paths, so no identifiers.</summary>
    public void WriteTo(System.Text.StringBuilder sb)
    {
        static string N(double v) => v.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture);
        var all = routes.OrderBy(kv => kv.Key, StringComparer.Ordinal).Select(kv =>
        {
            var space = kv.Key.IndexOf(' ');
            lock (kv.Value.Gate)
                return (Labels: $"method=\"{kv.Key[..space]}\",route=\"{kv.Key[(space + 1)..]}\"", kv.Value.Count, kv.Value.Sum, Buckets: (long[])kv.Value.Buckets.Clone(), Classes: (long[])kv.Value.Classes.Clone());
        }).ToList();
        sb.Append("# HELP http_requests_total Requests answered, by route and status class.\n# TYPE http_requests_total counter\n");
        foreach (var r in all)
            for (var c = 1; c <= 5; c++)
                if (r.Classes[c] > 0) sb.Append($"http_requests_total{{{r.Labels},status=\"{c}xx\"}} {r.Classes[c]}\n");
        sb.Append("# HELP http_request_duration_seconds How long requests took.\n# TYPE http_request_duration_seconds histogram\n");
        foreach (var r in all)
        {
            for (var i = 0; i < BucketMs.Length; i++) sb.Append($"http_request_duration_seconds_bucket{{{r.Labels},le=\"{N(BucketMs[i] / 1000)}\"}} {r.Buckets[i]}\n");
            sb.Append($"http_request_duration_seconds_bucket{{{r.Labels},le=\"+Inf\"}} {r.Count}\nhttp_request_duration_seconds_sum{{{r.Labels}}} {N(r.Sum / 1000)}\nhttp_request_duration_seconds_count{{{r.Labels}}} {r.Count}\n");
        }
    }

    static double Pct(double[] sorted, double p) => sorted.Length == 0 ? 0 : Math.Round(sorted[Math.Min(sorted.Length - 1, (int)Math.Ceiling(p * sorted.Length) - 1)]);
}

public sealed class RequestTimingMiddleware(RequestDelegate next, RequestTimings timings, ILogger<RequestTimingMiddleware> log, TimeProvider clock)
{
    public async Task InvokeAsync(HttpContext http)
    {
        if (!http.Request.Path.StartsWithSegments("/api")) { await next(http); return; }
        var start = Stopwatch.GetTimestamp();
        http.Response.OnStarting(() =>
        {
            http.Response.Headers["Server-Timing"] = $"app;dur={Stopwatch.GetElapsedTime(start).TotalMilliseconds:0.0}";
            return Task.CompletedTask;
        });
        try { await next(http); }
        finally
        {
            var ms = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
            // Route template only (e.g. /api/visits/{id:guid}); unmatched paths are grouped so arbitrary URLs never accumulate.
            var route = (http.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "(unmatched)";
            timings.Record(http.Request.Method, route, http.Response.StatusCode, ms, clock.GetUtcNow());
            if (ms >= RequestTimings.SlowMs)
                log.LogWarning("Slow request {Method} {Route} -> {Status} in {Ms:0} ms", http.Request.Method, route, http.Response.StatusCode, ms);
        }
    }
}
