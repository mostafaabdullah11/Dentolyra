using System.Diagnostics;

namespace Clinic.Api.Services.Assistant;

/// <summary>
/// One local model computes at a time. The language model and the speech model share one GPU (and one CPU), so running
/// them together would double the working memory and slow both down.
/// </summary>
public sealed class InferenceGate
{
    private readonly SemaphoreSlim _slot = new(1, 1);

    /// <summary>Waits for the slot; null when it stays busy for the whole timeout. Dispose the lease to free it.</summary>
    public async Task<IDisposable?> EnterAsync(TimeSpan timeout, CancellationToken ct) =>
        await _slot.WaitAsync(timeout, ct) ? new Lease(_slot) : null;

    private sealed class Lease(SemaphoreSlim slot) : IDisposable
    {
        private int _released;
        public void Dispose() { if (Interlocked.Exchange(ref _released, 1) == 0) slot.Release(); }
    }

    /// <summary>
    /// Free memory (MB) of the NVIDIA GPU from the driver's own tool, or null when that cannot be known (no NVIDIA GPU,
    /// no tool). Used to choose the CPU before a load that would not fit.
    /// </summary>
    public static int? FreeGpuMemoryMb()
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo("nvidia-smi", "--query-gpu=memory.free --format=csv,noheader,nounits")
            { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true });
            if (p is null) return null;
            if (!p.WaitForExit(2000)) { p.Kill(); return null; }
            return int.TryParse(p.StandardOutput.ReadLine()?.Trim(), out var mb) ? mb : null;
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException or IOException) { return null; }
    }
}
