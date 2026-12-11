using Signal.Server.Services;

internal static class ListeningTimeChecks
{
    private static void Check(bool value, string why) { if (!value) throw new Exception(why); }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    public static async Task RunAsync()
    {
        var directory = Path.Combine(Path.GetTempPath(), "signal-listening-time-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "listening-time.db");
        try
        {
            var now = new DateTimeOffset(2026, 12, 12, 1, 0, 0, TimeSpan.Zero);
            var clock = new FixedClock(now);
            var service = new ListeningTimeService(path, clock);
            var monthStart = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.FromHours(13));
            ListeningTimeReport Report(string kind, DateTimeOffset started, long ms) =>
                new(Guid.NewGuid().ToString("N"), kind, started.ToUnixTimeMilliseconds(), ms);

            var empty = service.Summarize("owner", monthStart);
            Check(empty.Period.TotalMilliseconds == 0 && empty.TrackingSince is null, "New accounts start with no listening time.");

            var lastMonth = Report("recorded", monthStart.AddMinutes(-5), 60_000);
            var first = Report("recorded", now.AddMinutes(-30), 60_000);
            var second = Report("browser", now.AddMinutes(-20), 45_000);
            var accepted = service.Record("owner", [lastMonth, first, second]);
            Check(accepted.Length == 3, "Valid slices are acknowledged.");
            Check(service.Record("owner", [first, second]).Length == 2, "Retried slices are acknowledged again.");

            var summary = new ListeningTimeService(path, clock).Summarize("owner", monthStart);
            Check(summary.Period.RecordedMilliseconds == 60_000 && summary.Period.BrowserMilliseconds == 45_000,
                "Retries count once and the month starts at the caller's local midnight.");
            Check(summary.AllTime.TotalMilliseconds == 165_000, "All-time totals include earlier months.");
            Check(summary.TrackingSince == lastMonth.StartedAt, "Tracking starts at the first stored slice.");

            Check(service.Record("intruder", [first]).Length == 0, "Another account's slice ID is never acknowledged.");
            Check(service.Summarize("intruder", monthStart).AllTime.TotalMilliseconds == 0, "Listening time is account isolated.");

            var concurrent = Report("recorded", now.AddMinutes(-10), 30_000);
            await Task.WhenAll(Enumerable.Range(0, 8).Select(index => Task.Run(() =>
                new ListeningTimeService(path, clock).Record("owner", [concurrent]))));
            Check(service.Summarize("owner", monthStart).Period.RecordedMilliseconds == 90_000, "Concurrent uploads of one slice count once.");

            foreach (var invalid in new[]
            {
                Report("recorded", now, 0),
                Report("recorded", now.AddMinutes(-30), ListeningTimeService.MaximumSliceMilliseconds + 1),
                Report("other", now.AddMinutes(-1), 1_000),
                Report("recorded", now.AddDays(-63), 1_000),
                Report("recorded", now.AddMinutes(20), 1_000),
                new ListeningTimeReport("not-a-guid", "recorded", now.ToUnixTimeMilliseconds(), 1_000),
            })
            {
                try { service.Record("owner", [invalid]); throw new Exception($"An invalid slice was accepted: {invalid}"); }
                catch (ArgumentException) { }
            }
            try { service.Record("owner", Enumerable.Range(0, ListeningTimeService.MaximumReportsPerUpload + 1).Select(_ => Report("browser", now.AddMinutes(-1), 1)).ToArray()); throw new Exception("An oversized upload was accepted."); }
            catch (ArgumentException) { }
            Check(service.Summarize("owner", monthStart).Period.TotalMilliseconds == 135_000, "Rejected uploads store nothing.");
        }
        finally
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            if (Directory.Exists(directory)) Directory.Delete(directory, true);
        }
        Console.WriteLine("Listening time passed monthly totals, retries, concurrency, account isolation and validation checks.");
    }
}
