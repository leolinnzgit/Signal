using System.Net;
using System.Text.Json;
using System.Xml.Linq;
using Microsoft.Extensions.Options;
using Signal.Server.Services;

internal static class ArticleAudioStreamChecks
{
    private static void Assert(bool condition, string message) { if (!condition) throw new Exception(message); }
    internal static async Task RunAsync()
    {
        await CheckReconnectAsync();
        await CheckSynthesizeReconnectAsync();
        using var client = new HttpClient(new Voices());
        var options = Options.Create(new AzureSpeechOptions { Provider = "Azure", Key = "fake-speech-key-for-streaming-tests", Region = "eastus" });
        var azure = new AzureSpeechSynthesizer(options);
        await CheckTokenQuotaAsync(azure, options.Value);
        var renderer = new AzureSpeechAudioRenderer(options, client, azure, Path.GetTempPath());
        var synth = new FakeStream();
        var service = new ArticleAudioStreamService(renderer, synth);
        var request = new HeadlineAudioRequest(["News <with> & punctuation.", "中文新聞。"], 3,
            Voices: new Dictionary<string, string> { ["en"] = "kokoro/bf_emma", ["zh"] = "kokoro/zf_xiaobei" });
        var session = await service.CreateAsync("owner", request, CancellationToken.None);
        Assert(service.Find("other-user", session.Id) is null && service.Find("owner", session.Id) == session, "A stream escaped its signed-in owner.");
        Assert(session.TryStart() && !session.TryStart(), "A second request could start duplicate cloud synthesis.");
        using var output = new MemoryStream();
        var writing = service.WriteAsync(session, output, CancellationToken.None);
        await synth.FirstBytes.Task.WaitAsync(TimeSpan.FromSeconds(3));
        Assert(output.Length > 0 && !writing.IsCompleted && !session.Status.Complete && session.Status.Starts.SequenceEqual([0d]) && synth.BatchSizes.SequenceEqual([1]),
            "The first audio bytes were buffered until synthesis completed.");
        synth.Release.SetResult();
        await writing;
        Assert(session.Status.Complete && session.Status.Starts.SequenceEqual([0d, 2d]) && session.Status.Duration == 4
            && session.Recording!.SequenceEqual(output.ToArray()) && synth.Voices.SequenceEqual([options.Value.EnglishVoice, options.Value.ChineseVoice])
            && synth.Texts.SequenceEqual(request.Titles), "Streaming lost text, voice fallback, timing or the completed replay.");
        var cancelled = await service.CreateAsync("cancelled-owner", request, CancellationToken.None);
        Assert(cancelled.TryStart(), "A new stream could not start.");
        synth.Reset();
        using var cancel = new CancellationTokenSource();
        using var partial = new MemoryStream();
        var cancelling = service.WriteAsync(cancelled, partial, cancel.Token);
        await synth.FirstBytes.Task.WaitAsync(TimeSpan.FromSeconds(3)); cancel.Cancel();
        try { await cancelling; throw new Exception("Streaming ignored cancellation."); } catch (OperationCanceledException) { }
        Assert(cancelled.Status.Error is not null && !cancelled.Status.Complete && cancelled.Recording is null && !cancelled.Running,
            "A cancelled partial stream was offered as a complete recording.");
        var exhausted = await service.CreateAsync("quota-owner", request, CancellationToken.None);
        synth.QuotaReached = true;
        try { await service.WriteAsync(exhausted, Stream.Null, CancellationToken.None); throw new Exception("A quota failure was lost."); }
        catch (HeadlineAudioUnavailableException exception) when (exception.Code == "quota") { }
        Assert(exhausted.Status is { Code: "quota", Complete: false, Error: not null } && exhausted.Recording is null,
            "The player did not receive the quota failure from a started stream.");
        synth.QuotaReached = false;
        synth.Reset(); synth.Release.SetResult();
        var longRequest = new HeadlineAudioRequest(Enumerable.Range(0, 32).Select(index => $"{index}: " + new string('a', 700)).ToArray(), 3);
        var longSession = await service.CreateAsync("long-owner", longRequest, CancellationToken.None);
        longSession.TryStart(); using var longOutput = new MemoryStream();
        await service.WriteAsync(longSession, longOutput, CancellationToken.None);
        Assert(longSession.Status.Complete && longSession.Status.Starts.Length == 32 && synth.LargestCharacters <= 1500
            && longSession.Status.Starts.Zip(longSession.Status.Starts.Skip(1)).All(pair => pair.Second > pair.First), "Long articles exceeded a cloud batch or lost timestamps between batches.");
        var briefing = new HeadlineAudioRequest(Enumerable.Range(0, 2_000).Select(index => $"Headline {index}: " + new string('a', 30)).Append(HeadlineAudioService.BriefingCompleteMessage).ToArray());
        var largeSession = await service.CreateAsync("briefing-owner", briefing, CancellationToken.None);
        largeSession.TryStart(); using var largeOutput = new MemoryStream();
        await service.WriteAsync(largeSession, largeOutput, CancellationToken.None);
        Assert(largeSession.Status.Complete && largeSession.Status.Starts.Length == 2_001
            && largeSession.Status.Starts.Zip(largeSession.Status.Starts.Skip(1)).All(pair => pair.Second > pair.First)
            && synth.BatchSizes.Max() <= 10 && synth.LargestCharacters <= 1500,
            "A large briefing could not stream every headline and its closing announcement in bounded batches.");
        foreach (var invalid in new[] {
            briefing with { Titles = briefing.Titles.Append("One too many").ToArray() },
            new HeadlineAudioRequest(Enumerable.Repeat(new string('a', 1_000), 401).ToArray())
        })
        {
            try { await service.CreateAsync("invalid-owner", invalid, CancellationToken.None); throw new Exception("An oversized stream was accepted."); }
            catch (ArgumentException) { }
        }
        Console.WriteLine("Article streaming passed reconnect, early audio, cancellation, replay and bounded multi-batch timing.");
    }

    private static async Task CheckReconnectAsync()
    {
        foreach (var (code, sentAudio, recover, shouldRetry) in new[]
        {
            ("authentication", false, true, true),
            ("connection", false, true, true),
            ("authentication", true, false, false),
            ("quota", false, false, false),
            ("authentication", false, false, true)
        })
        {
            var attempts = new List<bool>();
            var audio = new List<byte>();
            try
            {
                var duration = await AzureSpeechSynthesizer.StreamWithReconnectAsync(async (reconnect, write) =>
                {
                    attempts.Add(reconnect);
                    if (sentAudio || (reconnect && recover)) await write([42], CancellationToken.None);
                    if (!reconnect || !recover) throw new HeadlineAudioUnavailableException(code, "Test Speech failure");
                    return TimeSpan.FromSeconds(2);
                }, (bytes, _) => { audio.AddRange(bytes); return Task.CompletedTask; }, CancellationToken.None);
                Assert(recover && duration == TimeSpan.FromSeconds(2), "The retry did not finish with the recorded audio duration.");
            }
            catch (HeadlineAudioUnavailableException error) when (!recover && error.Code == code) { }
            Assert(attempts.SequenceEqual(shouldRetry ? [false, true] : [false]), $"Unexpected retry behavior for {code}.");
            Assert(audio.Count == (sentAudio || recover ? 1 : 0), "A reconnect lost or replayed audio bytes.");
        }
    }

    private static async Task CheckSynthesizeReconnectAsync()
    {
        foreach (var (code, recover, shouldRetry) in new[]
        {
            ("authentication", true, true),
            ("connection", true, true),
            ("quota", false, false),
            ("authentication", false, true)
        })
        {
            var attempts = new List<bool>();
            var expected = new AzureSpeechBatch([1, 2], new Dictionary<string, ulong>());
            try
            {
                var batch = await AzureSpeechSynthesizer.SynthesizeWithReconnectAsync(reconnect =>
                {
                    attempts.Add(reconnect);
                    if (!reconnect || !recover) throw new HeadlineAudioUnavailableException(code, "Test Speech failure");
                    return Task.FromResult(expected);
                }, CancellationToken.None);
                Assert(recover && ReferenceEquals(batch, expected), "Batch synthesis retry did not return the recovered batch.");
            }
            catch (HeadlineAudioUnavailableException error) when (!recover && error.Code == code) { }
            Assert(attempts.SequenceEqual(shouldRetry ? [false, true] : [false]), $"Unexpected batch synthesis retry behavior for {code}.");
        }
    }

    private static async Task CheckTokenQuotaAsync(AzureSpeechSynthesizer azure, AzureSpeechOptions options)
    {
        foreach (var (status, body, code) in new[]
        {
            (HttpStatusCode.Forbidden, "Out of call volume quota for SpeechServices F0 pricing tier.", "quota"),
            (HttpStatusCode.Forbidden, "Access denied by resource policy.", "authentication"),
            (HttpStatusCode.TooManyRequests, "Too many requests.", "quota")
        })
        {
            using var factory = new SpeechTokenClient(status, body);
            try
            {
                await azure.RequestTokenAsync(factory, options, CancellationToken.None);
                throw new Exception("A rejected token request was accepted.");
            }
            catch (HeadlineAudioUnavailableException exception) when (exception.Code == code) { }
        }
    }

    private sealed class SpeechTokenClient(HttpStatusCode status, string body) : HttpMessageHandler, IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Assert(request.Method == HttpMethod.Post && request.RequestUri?.AbsoluteUri == "https://eastus.api.cognitive.microsoft.com/sts/v1.0/issueToken",
                "The retry token request used an unexpected endpoint.");
            return Task.FromResult(new HttpResponseMessage(status) { Content = new StringContent(body) });
        }
    }

    private sealed class Voices : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
            => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new[] {
                new { ShortName = "en-NZ-MollyNeural", Locale = "en-NZ", DisplayName = "Molly", Gender = "Female", VoiceType = "Neural", Status = "GA" },
                new { ShortName = "zh-TW-HsiaoChenNeural", Locale = "zh-TW", DisplayName = "HsiaoChen", Gender = "Female", VoiceType = "Neural", Status = "GA" }
            })) });
    }
    private sealed class FakeStream : IAzureSpeechStreamer
    {
        internal TaskCompletionSource FirstBytes = new(TaskCreationOptions.RunContinuationsAsynchronously), Release = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal readonly List<string> Voices = [], Texts = [];
        internal readonly List<int> BatchSizes = [];
        internal int LargestCharacters;
        internal bool QuotaReached;
        internal void Reset() { FirstBytes = new(TaskCreationOptions.RunContinuationsAsynchronously); Release = new(TaskCreationOptions.RunContinuationsAsynchronously); }
        public async Task<TimeSpan> StreamAsync(string ssml, Func<byte[], CancellationToken, Task> write, Action<string, ulong> bookmark, CancellationToken token)
        {
            if (QuotaReached) throw new HeadlineAudioUnavailableException("quota", "Speech allowance reached.");
            XNamespace ns = "http://www.w3.org/2001/10/synthesis";
            var voices = XDocument.Parse(ssml).Root!.Elements(ns + "voice").ToArray();
            BatchSizes.Add(voices.Length);
            var characters = 0;
            for (var index = 0; index < voices.Length; index++)
            {
                var voice = voices[index];
                var text = string.Concat(voice.Nodes().OfType<XText>().Select(node => node.Value)); characters += text.Length;
                Voices.Add(voice.Attribute("name")!.Value); Texts.Add(text);
                bookmark(voice.Element(ns + "bookmark")!.Attribute("mark")!.Value, (ulong)index * 20_000_000);
                await write([0xff, 0xf3, 0x48, 0xc4], token);
                FirstBytes.TrySetResult(); await Release.Task.WaitAsync(token);
            }
            LargestCharacters = Math.Max(LargestCharacters, characters);
            return TimeSpan.FromSeconds(voices.Length * 2);
        }
    }
}
