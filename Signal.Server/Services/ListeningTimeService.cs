using Microsoft.Data.Sqlite;

namespace Signal.Server.Services;

public sealed record ListeningTimeReport(string Id, string Kind, long StartedAt, long Milliseconds);
public sealed record ListeningTimeUpload(ListeningTimeReport[] Reports);
public sealed record ListeningTimeTotals(long RecordedMilliseconds, long BrowserMilliseconds)
{
    public long TotalMilliseconds => RecordedMilliseconds + BrowserMilliseconds;
}
public sealed record ListeningTimeSummary(ListeningTimeTotals Period, ListeningTimeTotals AllTime, long? TrackingSince);
public sealed record ListeningTimeSlicePoint(string Kind, long StartedAt, long Milliseconds);

/// <summary>
/// Durable per-account playback time. Clients upload small slices with random IDs so
/// offline retries and keepalive uploads are counted exactly once.
/// </summary>
public sealed class ListeningTimeService
{
    internal const int MaximumReportsPerUpload = 100;
    // A slice is sealed after about a minute; allow slack for throttled background timers.
    internal const long MaximumSliceMilliseconds = 15 * 60_000;
    private static readonly TimeSpan MaximumAge = TimeSpan.FromDays(62);
    private readonly string? directory;
    private readonly string connectionString;
    private readonly TimeProvider clock;
    private readonly object initializeGate = new();
    private volatile bool initialized;

    public ListeningTimeService(IWebHostEnvironment environment)
        : this(Path.Combine(environment.ContentRootPath, "App_Data", "listening-time.db")) { }

    public ListeningTimeService(string path, TimeProvider? clock = null)
    {
        directory = Path.GetDirectoryName(path);
        connectionString = new SqliteConnectionStringBuilder { DataSource = path, DefaultTimeout = 5 }.ToString();
        this.clock = clock ?? TimeProvider.System;
    }

    public static void Validate(ListeningTimeReport report, DateTimeOffset now)
    {
        if (report.Id is not { Length: 32 } || !Guid.TryParseExact(report.Id, "N", out _)
            || report.Kind is not ("recorded" or "browser")
            || report.Milliseconds is <= 0 or > MaximumSliceMilliseconds
            || report.StartedAt < (now - MaximumAge).ToUnixTimeMilliseconds()
            || report.StartedAt + report.Milliseconds > now.AddMinutes(10).ToUnixTimeMilliseconds())
            throw new ArgumentException("The listening time report is invalid.");
    }

    private SqliteConnection Open()
    {
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        var connection = new SqliteConnection(connectionString);
        connection.Open();
        if (initialized) return connection;
        lock (initializeGate)
        {
            if (initialized) return connection;
            using var command = connection.CreateCommand();
            command.CommandText = """
                PRAGMA journal_mode = WAL;
                CREATE TABLE IF NOT EXISTS ListeningTime (
                    Id TEXT NOT NULL PRIMARY KEY,
                    UserId TEXT NOT NULL,
                    Kind TEXT NOT NULL,
                    StartedAt INTEGER NOT NULL,
                    Milliseconds INTEGER NOT NULL,
                    ReceivedAt INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS IX_ListeningTime_UserId_StartedAt ON ListeningTime (UserId, StartedAt);
                """;
            command.ExecuteNonQuery();
            initialized = true;
        }
        return connection;
    }

    /// <returns>The IDs now stored for this account, including earlier duplicates.</returns>
    public string[] Record(string userId, IReadOnlyList<ListeningTimeReport> reports)
    {
        if (string.IsNullOrEmpty(userId)) throw new UnauthorizedAccessException();
        if (reports.Count is 0 or > MaximumReportsPerUpload) throw new ArgumentException("Send between 1 and 100 listening time reports.");
        var now = clock.GetUtcNow();
        foreach (var report in reports) Validate(report, now);
        using var connection = Open();
        using var transaction = connection.BeginTransaction();
        using var insert = connection.CreateCommand();
        insert.Transaction = transaction;
        insert.CommandText = """
            INSERT OR IGNORE INTO ListeningTime (Id, UserId, Kind, StartedAt, Milliseconds, ReceivedAt)
            VALUES ($id, $user, $kind, $started, $milliseconds, $received)
            """;
        var id = insert.Parameters.Add("$id", SqliteType.Text);
        insert.Parameters.AddWithValue("$user", userId);
        var kind = insert.Parameters.Add("$kind", SqliteType.Text);
        var started = insert.Parameters.Add("$started", SqliteType.Integer);
        var milliseconds = insert.Parameters.Add("$milliseconds", SqliteType.Integer);
        insert.Parameters.AddWithValue("$received", now.ToUnixTimeMilliseconds());
        using var owner = connection.CreateCommand();
        owner.Transaction = transaction;
        owner.CommandText = "SELECT UserId FROM ListeningTime WHERE Id = $id";
        var ownerId = owner.Parameters.Add("$id", SqliteType.Text);
        var accepted = new List<string>(reports.Count);
        foreach (var report in reports)
        {
            id.Value = report.Id; kind.Value = report.Kind; started.Value = report.StartedAt; milliseconds.Value = report.Milliseconds;
            insert.ExecuteNonQuery();
            ownerId.Value = report.Id;
            // Another account's ID is never acknowledged, so it cannot be used to hide a slice.
            if (owner.ExecuteScalar() as string == userId) accepted.Add(report.Id);
        }
        transaction.Commit();
        return [.. accepted];
    }

    public ListeningTimeSummary Summarize(string userId, DateTimeOffset since)
    {
        if (string.IsNullOrEmpty(userId)) throw new UnauthorizedAccessException();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT
                COALESCE(SUM(CASE WHEN Kind = 'recorded' AND StartedAt >= $since THEN Milliseconds END), 0),
                COALESCE(SUM(CASE WHEN Kind = 'browser' AND StartedAt >= $since THEN Milliseconds END), 0),
                COALESCE(SUM(CASE WHEN Kind = 'recorded' THEN Milliseconds END), 0),
                COALESCE(SUM(CASE WHEN Kind = 'browser' THEN Milliseconds END), 0),
                MIN(StartedAt)
            FROM ListeningTime WHERE UserId = $user
            """;
        command.Parameters.AddWithValue("$user", userId);
        command.Parameters.AddWithValue("$since", since.ToUnixTimeMilliseconds());
        using var reader = command.ExecuteReader();
        reader.Read();
        return new(new(reader.GetInt64(0), reader.GetInt64(1)), new(reader.GetInt64(2), reader.GetInt64(3)),
            reader.IsDBNull(4) ? null : reader.GetInt64(4));
    }

    public ListeningTimeSlicePoint[] GetSlicesSince(string userId, DateTimeOffset since)
    {
        if (string.IsNullOrEmpty(userId)) throw new UnauthorizedAccessException();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT Kind, StartedAt, Milliseconds
            FROM ListeningTime
            WHERE UserId = $user AND StartedAt >= $since
            ORDER BY StartedAt ASC
            """;
        command.Parameters.AddWithValue("$user", userId);
        command.Parameters.AddWithValue("$since", since.ToUnixTimeMilliseconds());
        using var reader = command.ExecuteReader();
        var results = new List<ListeningTimeSlicePoint>();
        while (reader.Read())
        {
            results.Add(new ListeningTimeSlicePoint(reader.GetString(0), reader.GetInt64(1), reader.GetInt64(2)));
        }
        return [.. results];
    }
}
