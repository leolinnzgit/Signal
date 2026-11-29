using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Signal.Server.Controllers;
using Signal.Server.Services;

internal static class VoiceSearchChecks
{
    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private static byte[] CreateMinimalValidWavHeader()
    {
        var bytes = new byte[48];
        Encoding.ASCII.GetBytes("RIFF").CopyTo(bytes, 0);
        BitConverter.GetBytes(40).CopyTo(bytes, 4);
        Encoding.ASCII.GetBytes("WAVE").CopyTo(bytes, 8);
        Encoding.ASCII.GetBytes("fmt ").CopyTo(bytes, 12);
        BitConverter.GetBytes(16).CopyTo(bytes, 16);
        BitConverter.GetBytes((short)1).CopyTo(bytes, 20);
        BitConverter.GetBytes((short)1).CopyTo(bytes, 22);
        BitConverter.GetBytes(16000).CopyTo(bytes, 24);
        BitConverter.GetBytes(32000).CopyTo(bytes, 28);
        BitConverter.GetBytes((short)2).CopyTo(bytes, 32);
        BitConverter.GetBytes((short)16).CopyTo(bytes, 34);
        Encoding.ASCII.GetBytes("data").CopyTo(bytes, 36);
        BitConverter.GetBytes(4).CopyTo(bytes, 40);
        return bytes;
    }

    public static async Task RunAsync()
    {
        // 1. Disabled / Windows speech provider state
        var disabledOpts = Options.Create(new AzureSpeechOptions { Provider = "Windows" });
        var transcriber = new AzureSpeechTranscriber(disabledOpts, new TestHttpClientFactory(), NullLogger<AzureSpeechTranscriber>.Instance);
        Require(!transcriber.Enabled, "Transcriber should be disabled when Speech provider is Windows.");

        // 2. Enabled Azure speech provider validation
        var validOpts = Options.Create(new AzureSpeechOptions
        {
            Provider = "Azure",
            Key = "0123456789abcdef0123456789abcdef",
            Region = "australiaeast"
        });
        var enabledTranscriber = new AzureSpeechTranscriber(validOpts, new TestHttpClientFactory(), NullLogger<AzureSpeechTranscriber>.Instance);
        Require(enabledTranscriber.Enabled, "Transcriber should be enabled when valid Azure Speech options are configured.");

        // 3. Language tag normalization & injection prevention
        Require(AzureSpeechTranscriber.NormalizeLanguage("en-US") == "en-US", "Valid BCP-47 tag should be preserved.");
        Require(AzureSpeechTranscriber.NormalizeLanguage("zh-TW") == "zh-TW", "Mandarin tag should be preserved.");
        Require(AzureSpeechTranscriber.NormalizeLanguage("") == "en-NZ", "Empty tag should default to en-NZ.");
        Require(AzureSpeechTranscriber.NormalizeLanguage("en-NZ& evil=1") == "en-NZ", "Malformed language tag should fall back safely to en-NZ.");

        // 4. WAV magic header validation
        var validWav = CreateMinimalValidWavHeader();
        Require(AzureSpeechTranscriber.IsValidWaveHeader(validWav), "Minimal PCM WAV header should pass validation.");
        Require(!AzureSpeechTranscriber.IsValidWaveHeader(new byte[10]), "Truncated payload should fail WAV validation.");
        Require(!AzureSpeechTranscriber.IsValidWaveHeader(Encoding.ASCII.GetBytes(new string('A', 64))), "Non-RIFF payload should fail WAV validation.");

        var disabledRes = await transcriber.TranscribeWaveAsync(validWav, "en-NZ", CancellationToken.None);
        Require(!disabledRes.Available && disabledRes.Status == "Disabled", "Unconfigured transcriber should return Disabled status.");

        // 5. Azure STT JSON response parsing
        const string successDetailedJson = """
        {
            "RecognitionStatus": "Success",
            "Offset": 1200000,
            "Duration": 18500000,
            "NBest": [
                {
                    "Confidence": 0.942,
                    "Lexical": "renewable energy",
                    "Display": "Renewable energy."
                }
            ]
        }
        """;
        using (var doc = JsonDocument.Parse(successDetailedJson))
        {
            var parsed = AzureSpeechTranscriber.Parse(doc.RootElement);
            Require(parsed.Available, "Detailed NBest Success JSON should return Available=true.");
            Require(parsed.Text == "Renewable energy.", $"Expected 'Renewable energy.', got '{parsed.Text}'.");
        }

        const string noMatchJson = """{ "RecognitionStatus": "NoMatch" }""";
        using (var doc = JsonDocument.Parse(noMatchJson))
        {
            var parsed = AzureSpeechTranscriber.Parse(doc.RootElement);
            Require(!parsed.Available && parsed.Status == "NoMatch", "NoMatch JSON should return Available=false.");
        }

        // 6. Controller validation
        var controller = new VoiceSearchController(transcriber);
        var badAudio = await controller.TranscribeBytesAsync([1, 2, 3], "en-NZ", CancellationToken.None);
        Require(badAudio is BadRequestObjectResult, "Invalid WAV bytes should return BadRequest from VoiceSearchController.");

        var okDisabled = await controller.TranscribeBytesAsync(validWav, "en-NZ", CancellationToken.None);
        Require(okDisabled is OkObjectResult, "Valid WAV bytes should return structured VoiceTranscriptionResult.");

        // 7. F0 401 -> STS 403 -> S0 STT fallback, and F0 401 -> STS 401 -> no fallback
        const string f0Key = "f0-stt-primary-key-0123456789";
        const string s0Key = "s0-stt-fallback-key-0123456789";
        var fallbackOpts = Options.Create(new AzureSpeechOptions
        {
            Provider = "Azure",
            Key = f0Key,
            Region = "eastus",
            FallbackKey = s0Key,
        });

        var sttFallbackHandler = new FakeSttFallbackHandler(f0Key, s0Key, HttpStatusCode.Forbidden);
        using var sttClient = new HttpClient(sttFallbackHandler);
        var sttCreds = new AzureSpeechCredentialProvider(fallbackOpts, sttClient);
        var sttFallbackTranscriber = new AzureSpeechTranscriber(
            fallbackOpts,
            new DelegateHttpClientFactory(sttClient),
            NullLogger<AzureSpeechTranscriber>.Instance,
            sttCreds);
        var fallbackResult = await sttFallbackTranscriber.TranscribeWaveAsync(validWav, "en-NZ", CancellationToken.None);
        Require(fallbackResult.Available && fallbackResult.Text == "Fallback worked.", "STT did not fall back to S0 on STS 403.");
        Require(sttFallbackHandler.F0SttCalls == 1 && sttFallbackHandler.S0SttCalls == 1 && sttFallbackHandler.StsCalls == 1,
            "STT fallback did not call F0, probe STS, and retry with S0.");

        var sttDeniedHandler = new FakeSttFallbackHandler(f0Key, s0Key, HttpStatusCode.Unauthorized);
        using var sttDeniedClient = new HttpClient(sttDeniedHandler);
        var sttDeniedCreds = new AzureSpeechCredentialProvider(fallbackOpts, sttDeniedClient);
        var sttDeniedTranscriber = new AzureSpeechTranscriber(
            fallbackOpts,
            new DelegateHttpClientFactory(sttDeniedClient),
            NullLogger<AzureSpeechTranscriber>.Instance,
            sttDeniedCreds);
        var deniedResult = await sttDeniedTranscriber.TranscribeWaveAsync(validWav, "en-NZ", CancellationToken.None);
        Require(!deniedResult.Available && sttDeniedHandler.S0SttCalls == 0, "STT fell back to S0 when STS returned 401 instead of 403.");

        // 8. STT respects FallbackMonthlyCharacterLimit = 0 without calling S0
        var zeroCapOpts = Options.Create(new AzureSpeechOptions
        {
            Provider = "Azure",
            Key = f0Key,
            Region = "eastus",
            FallbackKey = s0Key,
            FallbackMonthlyCharacterLimit = 0,
        });
        var zeroSttHandler = new FakeSttFallbackHandler(f0Key, s0Key, HttpStatusCode.Forbidden);
        using var zeroSttClient = new HttpClient(zeroSttHandler);
        var zeroSttCreds = new AzureSpeechCredentialProvider(zeroCapOpts, zeroSttClient);
        var zeroSttTranscriber = new AzureSpeechTranscriber(
            zeroCapOpts,
            new DelegateHttpClientFactory(zeroSttClient),
            NullLogger<AzureSpeechTranscriber>.Instance,
            zeroSttCreds);
        var zeroCapResult = await zeroSttTranscriber.TranscribeWaveAsync(validWav, "en-NZ", CancellationToken.None);
        Require(!zeroCapResult.Available && zeroCapResult.Status == "QuotaExceeded" && zeroSttHandler.S0SttCalls == 0,
            "STT called S0 despite FallbackMonthlyCharacterLimit = 0.");
    }

    private sealed class TestHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private sealed class DelegateHttpClientFactory(HttpClient client) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => client;
    }

    private sealed class FakeSttFallbackHandler(string f0Key, string s0Key, HttpStatusCode stsStatus) : HttpMessageHandler
    {
        public int F0SttCalls, S0SttCalls, StsCalls;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var key = request.Headers.TryGetValues("Ocp-Apim-Subscription-Key", out var values) ? values.FirstOrDefault() : "";
            if (request.RequestUri?.AbsolutePath == "/sts/v1.0/issueToken")
            {
                StsCalls++;
                return Task.FromResult(new HttpResponseMessage(stsStatus));
            }

            if (key == f0Key)
            {
                F0SttCalls++;
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
            }
            if (key == s0Key)
            {
                S0SttCalls++;
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent("""{"RecognitionStatus":"Success","DisplayText":"Fallback worked."}""", Encoding.UTF8, "application/json")
                });
            }
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
        }
    }
}
