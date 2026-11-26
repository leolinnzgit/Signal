using System.Net;
using System.Text.Json;

namespace Signal.Server.Services;

public sealed record BookmarkSearchHit(
    string Id,
    string Title,
    string Source,
    string Url,
    DateTimeOffset PublishedAt,
    DateTimeOffset? BookmarkedAt,
    string Excerpt,
    string[] Topics);

internal sealed record BookmarkIndexedDoc(
    string Id,
    string UserId,
    string Title,
    string Source,
    string Url,
    DateTimeOffset PublishedAt,
    DateTimeOffset? BookmarkedAt,
    string Excerpt,
    string[] Topics,
    string Fingerprint);

internal sealed record BookmarkIndexEntry(string Id, string UserId, string Fingerprint);

internal sealed class AzureBookmarkSearchIndex(
    HttpClient http,
    CortexNewsOptions settings)
{
    private const string ApiVersion = "2025-09-01";
    private const string VectorField = "embedding";
    private const int PageSize = 500;

    public static string BuildUserFilter(string userId)
    {
        if (string.IsNullOrWhiteSpace(userId) || userId.Any(char.IsControl))
            throw new ArgumentException("Invalid user ID for bookmark search filter.", nameof(userId));
        var escaped = userId.Replace("'", "''", StringComparison.Ordinal);
        return $"userId eq '{escaped}'";
    }

    public async Task EnsureIndexAsync(CancellationToken token)
    {
        using var lookup = await SendAsync(HttpMethod.Get, $"indexes/{settings.BookmarksIndexName}", settings.AdminKey, null, token);
        if (lookup.StatusCode != HttpStatusCode.NotFound)
        {
            lookup.EnsureSuccessStatusCode();
            return;
        }

        using var create = await SendAsync(HttpMethod.Post, "indexes", settings.AdminKey, new
        {
            name = settings.BookmarksIndexName,
            fields = new object[]
            {
                ScalarField("id", key: true, filterable: true, sortable: true),
                ScalarField("userId", filterable: true),
                ScalarField("title", searchable: true),
                ScalarField("source", searchable: true, facetable: true),
                ScalarField("url"),
                ScalarField("publishedAt", "Edm.DateTimeOffset", filterable: true, sortable: true),
                ScalarField("bookmarkedAt", "Edm.DateTimeOffset", filterable: true, sortable: true),
                ScalarField("excerpt", searchable: true),
                new { name = "topics", type = "Collection(Edm.String)", searchable = true, filterable = true, sortable = false, facetable = false, retrievable = true },
                ScalarField("fingerprint"),
                new
                {
                    name = VectorField, type = "Collection(Edm.Single)", searchable = true,
                    retrievable = false, stored = false, dimensions = CortexNewsEmbeddings.Dimensions,
                    vectorSearchProfile = "bookmarks",
                },
            },
            vectorSearch = new
            {
                algorithms = new[] { new { name = "exact", kind = "exhaustiveKnn", exhaustiveKnnParameters = new { metric = "cosine" } } },
                profiles = new[] { new { name = "bookmarks", algorithm = "exact" } },
            },
        }, token);
        if (create.StatusCode != HttpStatusCode.Conflict)
            create.EnsureSuccessStatusCode();
    }

    public Task<BookmarkSearchHit[]> SearchAsync(
        string userId,
        string query,
        float[] vector,
        int count,
        CancellationToken token) =>
        SearchAsync<BookmarkSearchHit>(settings.QueryKey, new
        {
            search = EscapeSearchText(query),
            searchFields = "title,excerpt,source,topics",
            select = "id,title,source,url,publishedAt,bookmarkedAt,excerpt,topics",
            filter = BuildUserFilter(userId),
            vectorQueries = new[] { new { kind = "vector", vector, fields = VectorField, k = Math.Clamp(count, 1, 20) } },
            top = Math.Clamp(count, 1, 20),
        }, token);

    public async Task<List<BookmarkIndexEntry>> ListAsync(CancellationToken token)
    {
        var entries = new List<BookmarkIndexEntry>();
        while (true)
        {
            var page = await SearchAsync<BookmarkIndexEntry>(settings.AdminKey, new
            {
                search = "*",
                select = "id,userId,fingerprint",
                orderby = "id asc",
                skip = entries.Count,
                top = PageSize,
            }, token);
            entries.AddRange(page);
            if (page.Length < PageSize)
                return entries;
        }
    }

    public Task UpsertAsync(IEnumerable<(BookmarkIndexedDoc Doc, float[] Vector)> docs, CancellationToken token) =>
        WriteAsync(docs.Select(item => new Dictionary<string, object?>
        {
            ["@search.action"] = "upload",
            ["id"] = item.Doc.Id,
            ["userId"] = item.Doc.UserId,
            ["title"] = item.Doc.Title,
            ["source"] = item.Doc.Source,
            ["url"] = item.Doc.Url,
            ["publishedAt"] = item.Doc.PublishedAt,
            ["bookmarkedAt"] = item.Doc.BookmarkedAt,
            ["excerpt"] = item.Doc.Excerpt,
            ["topics"] = item.Doc.Topics,
            ["fingerprint"] = item.Doc.Fingerprint,
            [VectorField] = item.Vector,
        }), token);

    public Task DeleteAsync(IEnumerable<string> ids, CancellationToken token) =>
        WriteAsync(ids.Select(id => new Dictionary<string, object?> { ["@search.action"] = "delete", ["id"] = id }), token);

    private async Task WriteAsync(IEnumerable<Dictionary<string, object?>> actions, CancellationToken token)
    {
        foreach (var batch in actions.Chunk(50))
        {
            using var response = await SendAsync(HttpMethod.Post, $"indexes/{settings.BookmarksIndexName}/docs/index",
                settings.AdminKey, new { value = batch }, token);
            response.EnsureSuccessStatusCode();
            var results = await response.Content.ReadFromJsonAsync<SearchPage<IndexWriteResult>>(token);
            if (results?.Value is not { } values || values.Length != batch.Length || values.Any(result => !result.Status))
                throw new InvalidOperationException("Azure Search did not index every bookmark document in the batch.");
        }
    }

    private async Task<T[]> SearchAsync<T>(string key, object body, CancellationToken token)
    {
        using var response = await SendAsync(HttpMethod.Post, $"indexes/{settings.BookmarksIndexName}/docs/search", key, body, token);
        response.EnsureSuccessStatusCode();
        var page = await response.Content.ReadFromJsonAsync<SearchPage<T>>(token);
        return page?.Value ?? throw new JsonException("Azure Search returned an invalid bookmark result page.");
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string route, string key, object? body, CancellationToken token)
    {
        using var request = new HttpRequestMessage(method, new Uri(settings.EndpointUri!, $"{route}?api-version={ApiVersion}"));
        request.Headers.Add("api-key", key);
        if (body is not null) request.Content = JsonContent.Create(body);
        return await http.SendAsync(request, token);
    }

    private static object ScalarField(string name, string type = "Edm.String", bool key = false,
        bool searchable = false, bool filterable = false, bool sortable = false, bool facetable = false) =>
        new { name, type, key, searchable, filterable, sortable, facetable, retrievable = true };

    private static string EscapeSearchText(string query) =>
        string.Concat(query.Select(character => "+|\"()'\\-*".Contains(character) ? $"\\{character}" : character.ToString()));

    private sealed record SearchPage<T>(T[] Value);
    private sealed record IndexWriteResult(bool Status);
}
