using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Signal.Server.Services;

internal static class DocumentIntelligenceChecks
{
    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    public static async Task RunAsync()
    {
        // 1. Options validation
        var disabled = new AzureDocumentIntelligenceOptions();
        Assert(!disabled.Enabled, "Unconfigured Document Intelligence options must be disabled.");
        var valid = new AzureDocumentIntelligenceOptions
        {
            Endpoint = "https://signal-doc.cognitiveservices.azure.com/",
            Key = "12345678901234567890123456789012"
        };
        Assert(valid.Enabled, "Valid Document Intelligence options should be enabled.");

        // 2. PDF header check
        Assert(AzureDocumentIntelligenceService.IsPdfHeader("%PDF-1.7\n"u8), "Valid PDF header must be accepted.");
        Assert(!AzureDocumentIntelligenceService.IsPdfHeader("<html>"u8), "HTML payload must not pass PDF header check.");

        // 3. Layout parsing (paragraphs, header/footer exclusion, and tables)
        const string layoutJson = """
        {
          "status": "succeeded",
          "analyzeResult": {
            "content": "Monetary Policy Statement\n\nOCR fallback ignored when paragraphs exist.",
            "paragraphs": [
              { "role": "pageHeader", "content": "RBNZ CONFIDENTIAL DRAFT" },
              { "role": "title", "content": "Monetary Policy Statement November 2026" },
              { "role": "sectionHeading", "content": "Key Projections" },
              { "content": "Consumer price inflation returned inside the target band." },
              { "role": "pageFooter", "content": "Page 1 of 42" }
            ],
            "tables": [
              {
                "cells": [
                  { "rowIndex": 0, "columnIndex": 0, "content": "Metric" },
                  { "rowIndex": 0, "columnIndex": 1, "content": "Forecast" },
                  { "rowIndex": 1, "columnIndex": 0, "content": "OCR" },
                  { "rowIndex": 1, "columnIndex": 1, "content": "3.25%" }
                ]
              }
            ]
          }
        }
        """;
        using (var doc = JsonDocument.Parse(layoutJson))
        {
            var parsed = AzureDocumentIntelligenceService.ParseAnalyzeResult(doc.RootElement, new Uri("https://www.rbnz.govt.nz/mps.pdf"));
            Assert(parsed.Available && parsed.Article is not null, "Parsed layout result should be available.");
            Assert(parsed.Article!.SiteName == "rbnz.govt.nz", $"Expected siteName rbnz.govt.nz, got {parsed.Article.SiteName}.");
            Assert(parsed.Article.Paragraphs.Count == 4, $"Expected 3 body paragraphs + 1 table, got {parsed.Article.Paragraphs.Count}.");
            Assert(!parsed.Article.Paragraphs.Any(p => p.Contains("Page 1 of 42")), "Page footers must be excluded.");
            Assert(parsed.Article.Paragraphs.Any(p => p.Contains("Table: Metric | Forecast; OCR | 3.25%")), "Table summary must be extracted.");
        }

        // 4. Fallback to analyzeResult.content when paragraphs array is empty
        const string contentOnlyJson = """
        {
          "status": "succeeded",
          "analyzeResult": {
            "content": "First extracted PDF paragraph.\n\nSecond extracted PDF paragraph.",
            "paragraphs": []
          }
        }
        """;
        using (var doc = JsonDocument.Parse(contentOnlyJson))
        {
            var parsed = AzureDocumentIntelligenceService.ParseAnalyzeResult(doc.RootElement, new Uri("https://example.com/report.pdf"));
            Assert(parsed.Available && parsed.Article!.Paragraphs.Count == 2, "Fallback content splitting should extract 2 paragraphs.");
        }

        // 5. ArticleReaderService PDF handling: disabled state & mocked extraction
        var pdfBytes = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF");
        using var articleHttp = new HttpClient(new FakePdfArticleHandler(pdfBytes));
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var unconfiguredReader = new ArticleReaderService(articleHttp, cache, NullLogger<ArticleReaderService>.Instance);
        var unconfiguredResult = await unconfiguredReader.ReadAsync("https://93.184.216.34/doc.pdf", CancellationToken.None, storeSearchText: false);
        Assert(!unconfiguredResult.Available && unconfiguredResult.Reason.Contains("Azure AI Document Intelligence"),
            "Unconfigured PDF reader should explain how to enable PDF support.");

        var docClientFactory = new FakeDocIntelClientFactory(layoutJson);
        var docService = new AzureDocumentIntelligenceService(Options.Create(valid), docClientFactory, NullLogger<AzureDocumentIntelligenceService>.Instance);
        using var cache2 = new MemoryCache(new MemoryCacheOptions());
        var pdfReader = new ArticleReaderService(articleHttp, cache2, NullLogger<ArticleReaderService>.Instance, documentIntelligence: docService);
        var extractedPdf = await pdfReader.ReadAsync("https://93.184.216.34/doc.pdf", CancellationToken.None, storeSearchText: false);
        Assert(extractedPdf.Available && extractedPdf.Article is not null && extractedPdf.Article.Paragraphs.Count == 4,
            "Enabled Document Intelligence should extract PDF paragraphs into Signal Reader.");

        Console.WriteLine("Azure Document Intelligence PDF reader checks passed: header check, layout/table parsing, unconfigured guidance, and end-to-end extraction.");
    }

    private sealed class FakePdfArticleHandler(byte[] pdfBytes) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var res = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(pdfBytes)
            };
            res.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/pdf");
            return Task.FromResult(res);
        }
    }

    private sealed class FakeDocIntelClientFactory(string layoutJson) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new FakeDocIntelHandler(layoutJson));
    }

    private sealed class FakeDocIntelHandler(string layoutJson) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (request.Method == HttpMethod.Post)
            {
                var accepted = new HttpResponseMessage(HttpStatusCode.Accepted);
                accepted.Headers.Add("operation-location", "https://signal-doc.cognitiveservices.azure.com/documentintelligence/documentModels/prebuilt-layout/analyzeResults/job-1?api-version=2024-11-30");
                return Task.FromResult(accepted);
            }
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(layoutJson, Encoding.UTF8, "application/json")
            });
        }
    }
}
