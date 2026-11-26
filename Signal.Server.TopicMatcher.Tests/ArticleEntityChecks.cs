using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Signal.Server.Services;

internal static class ArticleEntityChecks
{
    public static async Task RunAsync()
    {
        static void Assert(bool condition, string message) { if (!condition) throw new Exception(message); }

        var sampleNerJson = """
        {
          "kind": "EntityRecognitionResults",
          "results": {
            "documents": [
              {
                "id": "1",
                "entities": [
                  {
                    "text": "Microsoft",
                    "category": "Organization",
                    "confidenceScore": 0.98
                  },
                  {
                    "text": "microsoft",
                    "category": "Organization",
                    "confidenceScore": 0.95
                  },
                  {
                    "text": "Satya Nadella",
                    "category": "Person",
                    "confidenceScore": 0.99
                  },
                  {
                    "text": "Seattle",
                    "category": "Location",
                    "subcategory": "GPE",
                    "confidenceScore": 0.88
                  },
                  {
                    "text": "Uncertain Entity",
                    "category": "Person",
                    "confidenceScore": 0.40
                  },
                  {
                    "text": "Unknown Category Entity",
                    "category": "Quantity",
                    "confidenceScore": 0.99
                  }
                ]
              }
            ]
          }
        }
        """;

        using var doc = JsonDocument.Parse(sampleNerJson);
        var parsed = AzureLanguageEntityService.Parse(doc.RootElement);

        Assert(parsed.Length == 3, $"Expected 3 filtered entities, got {parsed.Length}.");
        Assert(parsed.Any(e => e.Text == "Satya Nadella" && e.Category == "Person"), "Expected Satya Nadella as Person.");
        Assert(parsed.Any(e => e.Text == "Microsoft" && e.Category == "Organization"), "Expected Microsoft as Organization.");
        Assert(parsed.Any(e => e.Text == "Seattle" && e.Category == "Location"), "Expected Seattle as Location.");
        Assert(!parsed.Any(e => e.Text == "Uncertain Entity"), "Low confidence entity must be filtered out.");
        Assert(!parsed.Any(e => e.Category == "Quantity"), "Unsupported categories must be excluded.");

        var disabledOptions = Options.Create(new AzureLanguageOptions());
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var disabledService = new AzureLanguageEntityService(disabledOptions, new DummyClientFactory(), cache);
        var result = await disabledService.ExtractEntitiesAsync("Sample article text about Microsoft and tech.", CancellationToken.None);
        Assert(!result.Available, "Disabled service must report unavailable.");
        Assert(result.Entities.Length == 0, "Disabled service must return no entities.");

        // Azure Language Sentiment checks
        var sampleSentimentJson = """
        {
          "kind": "SentimentAnalysisResults",
          "results": {
            "documents": [
              {
                "id": "1",
                "sentiment": "positive",
                "confidenceScores": {
                  "positive": 0.88,
                  "neutral": 0.10,
                  "negative": 0.02
                }
              }
            ]
          }
        }
        """;
        using var sentimentDoc = JsonDocument.Parse(sampleSentimentJson);
        var parsedSentiment = AzureLanguageSentimentService.Parse(sentimentDoc.RootElement);
        Assert(parsedSentiment.Available, "Valid sentiment response must report available.");
        Assert(parsedSentiment.Sentiment == "positive", "Expected positive sentiment.");
        Assert(parsedSentiment.PositiveScore == 0.88, "Positive score was parsed incorrectly.");
        Assert(parsedSentiment.NeutralScore == 0.10, "Neutral score was parsed incorrectly.");
        Assert(parsedSentiment.NegativeScore == 0.02, "Negative score was parsed incorrectly.");

        var disabledSentimentService = new AzureLanguageSentimentService(disabledOptions, new DummyClientFactory(), cache);
        var sentimentResult = await disabledSentimentService.AnalyzeSentimentAsync("Sample text for sentiment.", CancellationToken.None);
        Assert(!sentimentResult.Available, "Disabled sentiment service must report unavailable.");

        // Opinion mining + Entity Linking checks
        const string opinionJson = """
        {
          "kind": "SentimentAnalysisResults",
          "results": {
            "documents": [
              {
                "id": "1",
                "sentiment": "mixed",
                "confidenceScores": { "positive": 0.45, "neutral": 0.15, "negative": 0.40 },
                "sentences": [
                  {
                    "text": "Revenue surged while guidance disappointed.",
                    "minedOpinions": [
                      {
                        "target": { "text": "Revenue", "sentiment": "positive", "confidenceScores": { "positive": 0.98, "negative": 0.02 } },
                        "assessments": [{ "text": "surged" }]
                      },
                      {
                        "target": { "text": "guidance", "sentiment": "negative", "confidenceScores": { "positive": 0.01, "negative": 0.99 } },
                        "assessments": [{ "text": "disappointed" }]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        }
        """;
        using (var opinionDoc = JsonDocument.Parse(opinionJson))
        {
            var mined = AzureLanguageSentimentService.Parse(opinionDoc.RootElement);
            Assert(mined.Opinions.Length == 2, $"Expected 2 mined opinions, got {mined.Opinions.Length}.");
            Assert(mined.Opinions.Any(o => o.Target == "Revenue" && o.Sentiment == "positive" && o.Assessments.Contains("surged")),
                "Expected positive Revenue opinion.");
            Assert(mined.Opinions.Any(o => o.Target == "guidance" && o.Sentiment == "negative" && o.Assessments.Contains("disappointed")),
                "Expected negative guidance opinion.");
        }

        const string entityLinkingJson = """
        {
          "kind": "EntityLinkingResults",
          "results": {
            "documents": [
              {
                "id": "1",
                "entities": [
                  {
                    "name": "Microsoft",
                    "url": "https://en.wikipedia.org/wiki/Microsoft",
                    "matches": [{ "text": "Microsoft", "confidenceScore": 0.91 }]
                  },
                  {
                    "name": "EvilLink",
                    "url": "https://phishing.example.com/Microsoft",
                    "matches": [{ "text": "Satya Nadella", "confidenceScore": 0.99 }]
                  }
                ]
              }
            ]
          }
        }
        """;
        using (var linkDoc = JsonDocument.Parse(entityLinkingJson))
        {
            var linked = AzureLanguageEntityService.ParseLinkedEntities(linkDoc.RootElement);
            Assert(linked.Length == 1 && linked[0].CanonicalName == "Microsoft", "Non-Wikipedia URLs must be rejected.");
            var merged = AzureLanguageEntityService.MergeLinkedEntities(parsed, linked);
            var ms = merged.Single(e => e.Text == "Microsoft");
            Assert(ms.WikipediaUrl == "https://en.wikipedia.org/wiki/Microsoft", "Wikipedia URL should merge onto matching entity.");
            Assert(merged.Single(e => e.Text == "Satya Nadella").WikipediaUrl is null, "Rejected link must not attach.");
        }

        // Azure Language Key Phrases checks
        var sampleKeyPhrasesJson = """
        {
          "kind": "KeyPhraseExtractionResults",
          "results": {
            "documents": [
              {
                "id": "1",
                "keyPhrases": [
                  "cloud AI advancements",
                  "Satya Nadella",
                  "Microsoft Azure",
                  "Satya Nadella",
                  "a",
                  "very productive year for modern technology platforms"
                ]
              }
            ]
          }
        }
        """;
        using var kpDoc = JsonDocument.Parse(sampleKeyPhrasesJson);
        var parsedKp = AzureLanguageKeyPhraseService.Parse(kpDoc.RootElement);
        Assert(parsedKp.Available, "Valid key phrase response must report available.");
        Assert(parsedKp.KeyPhrases.Length == 4, $"Expected 4 filtered key phrases, got {parsedKp.KeyPhrases.Length}.");
        Assert(parsedKp.KeyPhrases[0] == "cloud AI advancements", "First key phrase was parsed incorrectly.");
        Assert(!parsedKp.KeyPhrases.Contains("a"), "Single-character phrases must be filtered out.");

        var disabledKpService = new AzureLanguageKeyPhraseService(disabledOptions, new DummyClientFactory(), cache);
        var kpResult = await disabledKpService.ExtractKeyPhrasesAsync("Sample text for key phrases.", CancellationToken.None);
        Assert(!kpResult.Available, "Disabled key phrase service must report unavailable.");

        Console.WriteLine("Azure Language entity recognition, sentiment, and key phrases checks passed: parsing, filtering, deduplication and disabled state.");
    }

    private sealed class DummyClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }
}
