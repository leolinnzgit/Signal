using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace Signal.Server.Services;

public sealed class AzureDocumentIntelligenceService(
    IOptions<AzureDocumentIntelligenceOptions> options,
    IHttpClientFactory clients,
    ILogger<AzureDocumentIntelligenceService> logger)
{
    public const string HttpClientName = "AzureDocumentIntelligence";
    public const int MaximumPdfBytes = 4 * 1024 * 1024;
    private const int MaximumParagraphs = 80;
    private const int MaximumTextLength = 30_000;
    private const int MaximumTables = 6;

    public bool Enabled => options.Value.Enabled;

    public static bool IsPdfHeader(ReadOnlySpan<byte> bytes) =>
        bytes.Length >= 5
        && bytes[0] == (byte)'%'
        && bytes[1] == (byte)'P'
        && bytes[2] == (byte)'D'
        && bytes[3] == (byte)'F'
        && bytes[4] == (byte)'-';

    public async Task<ArticleReaderResult> ExtractPdfAsync(Uri finalUri, byte[] pdfBytes, CancellationToken token)
    {
        if (!Enabled)
            return new(false, "This link is a PDF document. Configure Azure AI Document Intelligence to read PDFs inside Signal, or open the original link.", null);

        if (pdfBytes.Length == 0 || pdfBytes.Length > MaximumPdfBytes || !IsPdfHeader(pdfBytes))
            return new(false, "This PDF exceeds the 4 MB reader limit or is not a valid PDF file.", null);

        Uri endpoint;
        try
        {
            endpoint = options.Value.Validate();
        }
        catch (InvalidOperationException ex)
        {
            logger.LogWarning(ex, "Azure Document Intelligence configuration is invalid.");
            return new(false, "Azure Document Intelligence configuration is incomplete.", null);
        }

        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(45));

        try
        {
            var client = clients.CreateClient(HttpClientName);
            var submitUri = new Uri(endpoint, "documentintelligence/documentModels/prebuilt-layout:analyze?api-version=2024-11-30");
            using var submit = CreateRequest(HttpMethod.Post, submitUri);
            submit.Content = JsonContent.Create(new { base64Source = Convert.ToBase64String(pdfBytes) });

            using var submitted = await client.SendAsync(submit, deadline.Token);
            if (!submitted.IsSuccessStatusCode)
            {
                logger.LogWarning("Azure Document Intelligence returned HTTP {StatusCode}.", (int)submitted.StatusCode);
                return new(false, submitted.StatusCode == HttpStatusCode.TooManyRequests
                    ? "Azure Document Intelligence rate limit was reached. Try again later or open the original PDF."
                    : "Azure Document Intelligence could not analyze this PDF. Open the original link to read it.", null);
            }

            if (!submitted.Headers.TryGetValues("operation-location", out var locations)
                || !Uri.TryCreate(locations.FirstOrDefault(), UriKind.Absolute, out var operationUri)
                || operationUri.GetLeftPart(UriPartial.Authority) != endpoint.GetLeftPart(UriPartial.Authority)
                || operationUri.UserInfo.Length != 0
                || !operationUri.AbsolutePath.StartsWith("/documentintelligence/", StringComparison.Ordinal))
            {
                return new(false, "Azure Document Intelligence did not return a valid analysis job.", null);
            }

            while (true)
            {
                await Task.Delay(TimeSpan.FromSeconds(1), deadline.Token);
                using var poll = CreateRequest(HttpMethod.Get, operationUri);
                using var polled = await client.SendAsync(poll, deadline.Token);
                if (!polled.IsSuccessStatusCode)
                    return new(false, "Azure Document Intelligence could not complete PDF extraction.", null);

                await polled.Content.LoadIntoBufferAsync(2_000_000, deadline.Token);
                using var doc = JsonDocument.Parse(await polled.Content.ReadAsStringAsync(deadline.Token));
                var status = doc.RootElement.TryGetProperty("status", out var statusProp)
                    ? statusProp.GetString() ?? ""
                    : "";

                if (status == "succeeded")
                    return ParseAnalyzeResult(doc.RootElement, finalUri);

                if (status is not ("notStarted" or "running"))
                    return new(false, "Azure Document Intelligence could not extract readable text from this PDF.", null);
            }
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested)
        {
            return new(false, "PDF extraction took too long. Open the original link to view the document.", null);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException)
        {
            logger.LogWarning(ex, "Azure Document Intelligence PDF extraction failed.");
            return new(false, "Azure Document Intelligence is temporarily unavailable.", null);
        }
    }

    public static ArticleReaderResult ParseAnalyzeResult(JsonElement root, Uri finalUri)
    {
        if (!root.TryGetProperty("analyzeResult", out var analyzeResult) || analyzeResult.ValueKind != JsonValueKind.Object)
            return new(false, "Azure Document Intelligence returned no readable content for this PDF.", null);

        var paragraphs = new List<string>();
        var totalChars = 0;

        void TryAddParagraph(string? raw)
        {
            if (paragraphs.Count >= MaximumParagraphs || totalChars >= MaximumTextLength) return;
            var cleaned = string.Join(' ', (raw ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            if (cleaned.Length == 0) return;
            if (totalChars + cleaned.Length > MaximumTextLength)
            {
                var remaining = MaximumTextLength - totalChars;
                if (remaining < 40) return;
                cleaned = cleaned[..remaining].TrimEnd();
            }
            paragraphs.Add(cleaned);
            totalChars += cleaned.Length;
        }

        if (analyzeResult.TryGetProperty("paragraphs", out var paraArray) && paraArray.ValueKind == JsonValueKind.Array)
        {
            foreach (var p in paraArray.EnumerateArray())
            {
                if (p.ValueKind != JsonValueKind.Object) continue;
                var role = p.TryGetProperty("role", out var roleProp) ? roleProp.GetString() ?? "" : "";
                if (role is "pageHeader" or "pageFooter" or "pageNumber") continue;
                var content = p.TryGetProperty("content", out var contentProp) ? contentProp.GetString() : null;
                TryAddParagraph(content);
            }
        }

        if (paragraphs.Count == 0 && analyzeResult.TryGetProperty("content", out var fullContentProp) && fullContentProp.ValueKind == JsonValueKind.String)
        {
            var fullText = fullContentProp.GetString() ?? "";
            foreach (var block in fullText.Split(["\r\n\r\n", "\n\n"], StringSplitOptions.RemoveEmptyEntries))
            {
                TryAddParagraph(block);
            }
        }

        if (analyzeResult.TryGetProperty("tables", out var tablesProp) && tablesProp.ValueKind == JsonValueKind.Array)
        {
            var tableCount = 0;
            foreach (var table in tablesProp.EnumerateArray())
            {
                if (tableCount >= MaximumTables || paragraphs.Count >= MaximumParagraphs || totalChars >= MaximumTextLength)
                    break;
                var formatted = FormatTable(table);
                if (!string.IsNullOrWhiteSpace(formatted))
                {
                    TryAddParagraph(formatted);
                    tableCount++;
                }
            }
        }

        if (paragraphs.Count == 0)
            return new(false, "Signal Reader could not find readable text in this PDF.", null);

        var siteName = finalUri.DnsSafeHost.StartsWith("www.", StringComparison.OrdinalIgnoreCase)
            ? finalUri.DnsSafeHost[4..]
            : finalUri.DnsSafeHost;

        return new ArticleReaderResult(
            true,
            "",
            new ReaderArticle(finalUri.AbsoluteUri, "PDF document", siteName, "", paragraphs));
    }

    private static string FormatTable(JsonElement table)
    {
        if (!table.TryGetProperty("cells", out var cellsProp) || cellsProp.ValueKind != JsonValueKind.Array)
            return "";

        var rows = new SortedDictionary<int, SortedDictionary<int, string>>();
        foreach (var cell in cellsProp.EnumerateArray())
        {
            var r = cell.TryGetProperty("rowIndex", out var rp) && rp.TryGetInt32(out var ri) ? ri : 0;
            var c = cell.TryGetProperty("columnIndex", out var cp) && cp.TryGetInt32(out var ci) ? ci : 0;
            if (r > 12 || c > 8) continue;
            var text = cell.TryGetProperty("content", out var tp) ? tp.GetString()?.Trim() ?? "" : "";
            text = string.Join(' ', text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
            if (text.Length == 0) continue;
            if (!rows.TryGetValue(r, out var cols))
            {
                cols = [];
                rows[r] = cols;
            }
            cols[c] = text;
        }

        if (rows.Count == 0) return "";
        var sb = new StringBuilder("Table: ");
        var rowStrings = rows.Values.Select(cols => string.Join(" | ", cols.Values));
        sb.Append(string.Join("; ", rowStrings));
        return sb.ToString();
    }

    private HttpRequestMessage CreateRequest(HttpMethod method, Uri uri)
    {
        var request = new HttpRequestMessage(method, uri);
        request.Headers.Add("Ocp-Apim-Subscription-Key", options.Value.Key.Trim());
        return request;
    }
}
