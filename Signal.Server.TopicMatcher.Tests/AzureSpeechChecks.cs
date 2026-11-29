using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Xml.Linq;
using Microsoft.CognitiveServices.Speech;
using Microsoft.Extensions.Options;
using Signal.Server.Services;

internal static class AzureSpeechChecks
{
    private static void Assert(bool condition, string message) { if (!condition) throw new Exception(message); }
    public static async Task RunLiveAsync()
    {
        var path = Environment.GetEnvironmentVariable("SIGNAL_AZURE_TEST_CONFIG") ?? @"C:\sites\SignalHost\appsettings.Production.json";
        using var configuration = JsonDocument.Parse(await File.ReadAllTextAsync(path));
        var settings = configuration.RootElement.GetProperty("Speech").Deserialize<AzureSpeechOptions>()!;
        settings.Validate();
        Assert(settings.Enabled, "The live Speech configuration must select Azure.");
        using var client = new HttpClient();
        var credentials = new AzureSpeechCredentialProvider(Options.Create(settings), client);
        var synth = new LiveSynthesizer(new AzureSpeechSynthesizer(Options.Create(settings), credentials));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var directory = Path.Combine(Path.GetTempPath(), "SignalAzureLive-" + Guid.NewGuid().ToString("N"));
        try
        {
            var renderer = new AzureSpeechAudioRenderer(Options.Create(settings), client, synth, directory, credentials);
            var service = new HeadlineAudioService(renderer);
            var request = new HeadlineAudioRequest(["Signal audio is ready.", "語音已準備好。", "Signal audio is ready."], 3,
                Voices: new Dictionary<string, string> { ["en"] = "kokoro/bf_emma", ["zh"] = "kokoro/zf_xiaobei" });
            if (settings.Prewarm)
            {
                Assert(await service.TryPrepareInBackgroundAsync(request, timeout.Token), "Live Azure could not save its background recording.");
            }
            else
            {
                Assert(!await service.TryPrepareInBackgroundAsync(request, timeout.Token), "Background preparation ran while Prewarm was disabled.");
            }
            var recording = await service.GenerateAsync(request, timeout.Token);
            Assert(service.EngineName == "azure-neural" && HeadlineAudioHealthCheck.IsCompleteRecording(recording, 3, 3),
                "Live Azure did not produce complete English and Chinese narration after switching from Kokoro.");
            await service.GenerateAsync(request with { Seconds = 6 }, timeout.Token);
            Assert(synth.Calls == 1, "Live replay did not reuse the cached Azure clips.");
            Console.WriteLine("Live Azure passed background opt-out/preparation check, English/Chinese audio, stale Kokoro voice fallback, timing, duplicate reuse and cached playback.");
        }
        finally { if (Directory.Exists(directory)) { foreach (var file in Directory.GetFiles(directory)) File.Delete(file); Directory.Delete(directory); } }
    }

    public static async Task RunAsync()
    {
        var defaults = new AzureSpeechOptions();
        Assert(!defaults.Prewarm, "Speech Prewarm must default to false so unread stories do not burn Speech quota.");
        Assert(defaults.FallbackMonthlyCharacterLimit == 500_000, "FallbackMonthlyCharacterLimit must default to 500,000 characters.");
        defaults.Validate();
        new AzureSpeechOptions { Provider = "Azure", Key = "valid-length-primary-key", Region = "eastus", FallbackKey = "valid-length-fallback-key" }.Validate();
        new AzureSpeechOptions { Provider = "Azure", Key = "valid-length-primary-key", Region = "eastus", FallbackKey = "valid-length-fallback-key", FallbackRegion = "australiaeast" }.Validate();
        foreach (var settings in new[] {
            new AzureSpeechOptions { Provider = "Azure" },
            new AzureSpeechOptions { Provider = "Azure", Key = "valid-length-test-key", Region = "example.com/path" },
            new AzureSpeechOptions { Provider = "Azure", Key = "invalid key with spaces", Region = "australiaeast" },
            new AzureSpeechOptions { Provider = "Azure", Key = "valid-length-primary-key", Region = "eastus", FallbackKey = "short" },
            new AzureSpeechOptions { Provider = "Azure", Key = "valid-length-primary-key", Region = "eastus", FallbackKey = "valid-length-fallback-key", FallbackRegion = "bad region!" },
            new AzureSpeechOptions { Provider = "Azure", Key = "valid-length-primary-key", Region = "eastus", FallbackKey = "valid-length-fallback-key", FallbackMonthlyCharacterLimit = -1 },
        })
        {
            try { settings.Validate(); throw new Exception("Invalid Azure configuration was accepted."); }
            catch (HeadlineAudioUnavailableException exception) when (exception.Code == "configuration") { }
        }
        CheckIncompleteAudio();
        CheckPronunciationLexicon();
        var directory = Path.Combine(Path.GetTempPath(), "SignalAzureTests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            var settings = new AzureSpeechOptions { Provider = "Azure", Prewarm = true, Key = "test-key-that-is-not-a-real-credential", Region = "australiaeast" };
            var handler = new VoiceHandler();
            using var client = new HttpClient(handler);
            var synth = new FakeSynthesizer();
            var renderer = new AzureSpeechAudioRenderer(Options.Create(settings), client, synth, directory);
            var service = new HeadlineAudioService(renderer);
            var voices = await service.GetVoicesAsync(CancellationToken.None);
            Assert(voices.Count == 4 && !voices.Any(voice => voice.Id.Contains(':')) && service.EngineName == "azure-neural", "The picker included preview, HD or unsupported voices.");
            Assert(AzureSpeechAudioRenderer.ChooseVoice(voices, "en-NZ", false, "en-US-GuyNeural", settings.EnglishVoice).Id == "en-US-GuyNeural"
                && AzureSpeechAudioRenderer.ChooseVoice(voices, "en-NZ", false, "old-windows-voice", settings.EnglishVoice).Id == "en-NZ-MollyNeural"
                && AzureSpeechAudioRenderer.ChooseVoice(voices, "zh-CN", true, "en-US-GuyNeural", settings.ChineseVoice).Id == "zh-TW-HsiaoChenNeural", "Voice selection or language fallback failed.");
            var titles = new[] { "<script>News & \"quotes\" 🚀.</script>", "今天的新聞。", "<script>News & \"quotes\" 🚀.</script>" };
            var recording = await service.GenerateAsync(new HeadlineAudioRequest(titles, 3), CancellationToken.None);
            Assert(HeadlineAudioHealthCheck.IsCompleteRecording(recording, 3, 3) && synth.Calls == 1 && synth.Clips == 2 && handler.Calls == 1
                && synth.Texts.Contains(titles[0] + ".") && synth.Voices[0] == "en-NZ-MollyNeural" && synth.Voices[1] == "zh-TW-HsiaoChenNeural"
                && BitConverter.ToInt32(recording.Wave, 4) == recording.Wave.Length - 8 && BitConverter.ToInt32(recording.Wave, 40) == recording.Wave.Length - 44,
                "Neural batching lost text, voices, bookmarks, timing or duplicate reuse.");
            Assert(recording.Wave.AsSpan(44, 19_200).SequenceEqual(recording.Wave.AsSpan(44 + (int)(recording.Starts[2] * 32_000), 19_200)), "Duplicate clips differed.");
            var warm = await service.GenerateAsync(new HeadlineAudioRequest(titles, 6), CancellationToken.None);
            Assert(synth.Calls == 1 && warm.Starts[1] == 6 && handler.Calls == 1, "Replaying or changing the gap made another cloud request.");
            var reopened = new AzureSpeechAudioRenderer(Options.Create(settings), client, synth, directory);
            await reopened.GenerateAsync(new HeadlineAudioRequest(titles, 3), CancellationToken.None);
            Assert(synth.Calls == 1, "Azure clips were not reused after reopening the cache.");
            await service.GenerateAsync(new HeadlineAudioRequest([titles[0]], 3, Voices: new Dictionary<string, string> { ["en"] = "en-US-GuyNeural" }), CancellationToken.None);
            Assert(synth.Calls == 2 && synth.Voices.Last() == "en-US-GuyNeural", "A new neural voice reused the old recording.");
            var unique = Enumerable.Range(0, 50).Select(index => $"Headline {index}: " + new string('a', 100)).ToArray();
            var before = synth.Calls;
            var batch = await service.GenerateAsync(new HeadlineAudioRequest(unique, 3), CancellationToken.None);
            Assert(HeadlineAudioHealthCheck.IsCompleteRecording(batch, 50, 3) && synth.Calls - before == 2 && synth.LargestBatchCharacters <= 4_000 && synth.LargestBatchClips <= 50,
                "A long briefing exceeded cloud batching limits or lost timing.");
            var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            synth.Hold = entered;
            using var abort = new CancellationTokenSource();
            var cancelled = service.GenerateAsync(new HeadlineAudioRequest(["Cancel this new headline"], 3), abort.Token);
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(2)); abort.Cancel();
            try { await cancelled; throw new Exception("Azure synthesis ignored cancellation."); } catch (OperationCanceledException) { }
            synth.Hold = null;
            await service.GenerateAsync(new HeadlineAudioRequest(["Read after cancellation"], 3), CancellationToken.None);
            synth.Failure = new HeadlineAudioUnavailableException("quota", "Azure request limit reached.");
            try { await service.GenerateAsync(new HeadlineAudioRequest(["Quota test"], 3), CancellationToken.None); throw new Exception("A quota error was silently replaced by Windows speech."); }
            catch (HeadlineAudioUnavailableException exception) when (exception.Code == "quota") { }
            synth.Failure = null;
            await service.GenerateAsync(new HeadlineAudioRequest(["Quota test"], 3), CancellationToken.None);
            await CheckBackgroundPriorityAsync(renderer, synth, titles[0]);
            var optedOut = new HeadlineAudioService(new AzureSpeechAudioRenderer(Options.Create(new AzureSpeechOptions {
                Provider = "Azure", Prewarm = false, Key = settings.Key, Region = settings.Region
            }), client, synth, directory));
            Assert(!await optedOut.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(["Disabled background request"], 3), default),
                "Azure preparation ignored its explicit opt-out.");
            var blockedCache = Path.Combine(directory, "blocked-cache");
            File.WriteAllText(blockedCache, "A file cannot contain cache clips.");
            var cannotSave = new HeadlineAudioService(new AzureSpeechAudioRenderer(Options.Create(settings), client, synth, blockedCache));
            try { await cannotSave.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(["Unsaved Azure background clip"], 3), default); throw new Exception("An unsaved Azure clip was reported as prepared."); }
            catch (HeadlineAudioUnavailableException exception) when (exception.Code == "cache") { }
            handler.Status = HttpStatusCode.Unauthorized;
            var denied = new AzureSpeechAudioRenderer(Options.Create(settings), client, synth, directory);
            try { await denied.GetVoicesAsync(CancellationToken.None); throw new Exception("An invalid key was accepted."); }
            catch (HeadlineAudioUnavailableException exception) when (exception.Code == "voices") { Assert(!exception.ToString().Contains(settings.Key), "A credential escaped into a diagnosis."); }
            await CheckQuotaFallbackAsync(directory);
        }
        finally { foreach (var file in Directory.GetFiles(directory)) File.Delete(file); Directory.Delete(directory); }
        Console.WriteLine("Azure neural recordings passed voices, escaped SSML, bookmark timing, batching, cache reuse, cancellation and quota checks without cloud calls.");
    }

    private static async Task CheckBackgroundPriorityAsync(AzureSpeechAudioRenderer renderer, FakeSynthesizer synth, string cachedTitle)
    {
        var service = new HeadlineAudioService(renderer);
        synth.Hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var background = service.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(["Azure background story"], 3), default);
        await synth.Hold.Task.WaitAsync(TimeSpan.FromSeconds(2));
        var before = synth.Calls;
        var ready = await service.GenerateAsync(new HeadlineAudioRequest([cachedTitle], 6), default);
        Assert(!background.IsCompleted && synth.Calls == before && HeadlineAudioHealthCheck.IsCompleteRecording(ready, 1, 6),
            "Cached Azure playback waited for or cancelled background synthesis.");
        synth.Hold = null;
        var foreground = await service.GenerateAsync(new HeadlineAudioRequest(["Azure requested story"], 3), default);
        Assert(!await background && HeadlineAudioHealthCheck.IsCompleteRecording(foreground, 1, 3), "Azure playback did not preempt background preparation.");
        Assert(!await service.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(["Azure between HTTP batches"], 3), default),
            "Azure background work restarted between playback batches.");
        Assert(await service.TryPrepareInBackgroundAsync(new HeadlineAudioRequest([cachedTitle], 3), default), "Azure background work did not reuse a ready clip.");
        service = new HeadlineAudioService(renderer);
        synth.Hold = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var stop = new CancellationTokenSource();
        background = service.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(["Azure shutdown story"], 3), stop.Token);
        await synth.Hold.Task.WaitAsync(TimeSpan.FromSeconds(2));
        stop.Cancel();
        try { await background; throw new Exception("Azure background synthesis ignored shutdown."); } catch (OperationCanceledException) { }
        synth.Hold = null;
    }

    private static void CheckIncompleteAudio()
    {
        var pcm = Enumerable.Repeat((byte)1, 44_800).ToArray();
        var complete = AzureSpeechAudioRenderer.SplitClips(new AzureSpeechBatch(pcm,
            new Dictionary<string, ulong> { ["clip-0-start"] = 0, ["clip-1-start"] = 7_000_000 }), 2);
        Assert(complete.Length == 2 && complete.All(clip => clip.Length == 22_400)
            && complete.SelectMany(clip => clip).SequenceEqual(pcm), "Start-only bookmarks lost or truncated narration.");
        foreach (var marks in new[] {
            new Dictionary<string, ulong>(),
            new Dictionary<string, ulong> { ["clip-0-start"] = 0 },
            new Dictionary<string, ulong> { ["clip-0-start"] = 0, ["clip-1-start"] = 0 },
            new Dictionary<string, ulong> { ["clip-0-start"] = 5_000_000, ["clip-1-start"] = 1_000_000 },
            new Dictionary<string, ulong> { ["clip-0-start"] = 0, ["clip-1-start"] = 20_000_000 },
        })
        {
            try { AzureSpeechAudioRenderer.SplitClips(new AzureSpeechBatch(pcm, marks), 2); throw new Exception("Incomplete Azure audio was accepted."); }
            catch (InvalidOperationException) { }
        }
        try { AzureSpeechAudioRenderer.SplitClips(new AzureSpeechBatch(new byte[19_200], new Dictionary<string, ulong> { ["clip-0-start"] = 0, ["clip-0-end"] = 6_000_000 }), 1); throw new Exception("Silent Azure audio was accepted."); }
        catch (InvalidOperationException) { }
    }

    private sealed class VoiceHandler : HttpMessageHandler
    {
        public int Calls;
        public HttpStatusCode Status = HttpStatusCode.OK;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Calls++;
            Assert(request.RequestUri?.Host == "australiaeast.tts.speech.microsoft.com" && request.RequestUri.AbsolutePath == "/cognitiveservices/voices/list"
                && request.Headers.Contains("Ocp-Apim-Subscription-Key"), "The voice endpoint was not authenticated at the trusted host.");
            var data = new[] {
                new { ShortName = "en-NZ-MollyNeural", Locale = "en-NZ", DisplayName = "Molly", Gender = "Female", VoiceType = "Neural", Status = "GA" },
                new { ShortName = "en-US-GuyNeural", Locale = "en-US", DisplayName = "Guy", Gender = "Male", VoiceType = "Neural", Status = "GA" },
                new { ShortName = "zh-TW-HsiaoChenNeural", Locale = "zh-TW", DisplayName = "HsiaoChen", Gender = "Female", VoiceType = "Neural", Status = "GA" },
                new { ShortName = "zh-CN-XiaoxiaoNeural", Locale = "zh-CN", DisplayName = "Xiaoxiao", Gender = "Female", VoiceType = "Neural", Status = "GA" },
                new { ShortName = "en-US-Ava:DragonHDLatestNeural", Locale = "en-US", DisplayName = "Ava HD", Gender = "Female", VoiceType = "Neural", Status = "GA" },
                new { ShortName = "en-US-PreviewNeural", Locale = "en-US", DisplayName = "Preview", Gender = "Female", VoiceType = "Neural", Status = "Preview" },
                new { ShortName = "fr-FR-DeniseNeural", Locale = "fr-FR", DisplayName = "Denise", Gender = "Female", VoiceType = "Neural", Status = "GA" },
            };
            return Task.FromResult(new HttpResponseMessage(Status) { Content = new StringContent(JsonSerializer.Serialize(data)) });
        }
    }

    private sealed class FakeSynthesizer : IAzureSpeechSynthesizer
    {
        public int Calls, Clips, LargestBatchCharacters, LargestBatchClips;
        public readonly List<string> Texts = [], Voices = [];
        public TaskCompletionSource? Hold;
        public Exception? Failure;
        public async Task<AzureSpeechBatch> SynthesizeAsync(string ssml, CancellationToken token)
        {
            Calls++;
            if (Hold is { } entered) { entered.SetResult(); await Task.Delay(Timeout.Infinite, token); }
            if (Failure is not null) throw Failure;
            XNamespace ns = "http://www.w3.org/2001/10/synthesis";
            var voices = XDocument.Parse(ssml).Root!.Elements(ns + "voice").ToArray();
            LargestBatchClips = Math.Max(LargestBatchClips, voices.Length);
            var characters = 0;
            var marks = new Dictionary<string, ulong>();
            using var pcm = new MemoryStream();
            foreach (var voice in voices)
            {
                var text = string.Concat(voice.DescendantNodes().OfType<XText>().Select(node => node.Value));
                characters += text.Length; Clips++; Texts.Add(text); Voices.Add(voice.Attribute("name")!.Value);
                marks[voice.Elements(ns + "bookmark").First().Attribute("mark")!.Value] = (ulong)(pcm.Length / 32_000d * TimeSpan.TicksPerSecond);
                var value = (byte)(SHA256.HashData(Encoding.UTF8.GetBytes(text + Voices.Last()))[0] % 254 + 1);
                pcm.Write(Enumerable.Repeat(value, 19_200).ToArray());
                pcm.Write(new byte[3_200]);
            }
            LargestBatchCharacters = Math.Max(LargestBatchCharacters, characters);
            return new AzureSpeechBatch(pcm.ToArray(), marks);
        }
    }

    private static void CheckPronunciationLexicon()
    {
        XNamespace ns = "http://www.w3.org/2001/10/synthesis";
        var ssml = AzureSpeechAudioRenderer.CreateSsml([
            new AzureSpeechAudioRenderer.Clip("en-NZ-MollyNeural", "RBNZ governor visits Whangārei & NVDA rallies."),
            new AzureSpeechAudioRenderer.Clip("zh-TW-HsiaoChenNeural", "NVDA 股價上漲。")
        ]);
        var doc = XDocument.Parse(ssml);
        var voices = doc.Root!.Elements(ns + "voice").ToArray();
        Assert(voices.Length == 2, "Expected 2 voice elements in lexicon SSML.");

        var enVoice = voices[0];
        var subs = enVoice.Elements(ns + "sub").ToArray();
        Assert(subs.Length == 3, $"Expected 3 <sub alias> tags for RBNZ, Whangārei, NVDA; got {subs.Length}.");
        Assert(subs.Any(s => s.Value == "RBNZ" && s.Attribute("alias")?.Value == "R B N Z"), "Missing RBNZ alias.");
        Assert(subs.Any(s => s.Value == "Whangārei" && s.Attribute("alias")?.Value == "Fah-ngah-ray"), "Missing Whangārei alias.");
        Assert(subs.Any(s => s.Value == "NVDA" && s.Attribute("alias")?.Value == "Nvidia"), "Missing NVDA alias.");
        Assert(string.Concat(enVoice.DescendantNodes().OfType<XText>().Select(n => n.Value)) == "RBNZ governor visits Whangārei & NVDA rallies.",
            "Lexicon SSML altered underlying text value.");

        var zhVoice = voices[1];
        Assert(!zhVoice.Elements(ns + "sub").Any(), "Chinese voice should not receive English SSML lexicon substitutions.");
    }

    private sealed class LiveSynthesizer(IAzureSpeechSynthesizer inner) : IAzureSpeechSynthesizer
    {
        public int Calls;
        public Task<AzureSpeechBatch> SynthesizeAsync(string ssml, CancellationToken token) { Calls++; return inner.SynthesizeAsync(ssml, token); }
    }

    private static async Task CheckQuotaFallbackAsync(string directory)
    {
        const string f0Key = "f0-primary-test-key-0123456789";
        const string s0Key = "s0-fallback-test-key-0123456789";
        var now = new DateTimeOffset(2026, 11, 29, 0, 0, 0, TimeSpan.Zero);
        var options = Options.Create(new AzureSpeechOptions
        {
            Provider = "Azure",
            Key = f0Key,
            Region = "eastus",
            FallbackKey = s0Key,
            FallbackRegion = "westus",
        });

        // 1. Primary 401 + STS 403 Quota Exceeded -> falls back to S0, respects cooldown, then retries F0 after cooldown.
        var handler = new FallbackHttpHandler(f0Key, s0Key) { StsStatus = HttpStatusCode.Forbidden, RetryAfterSeconds = 120 };
        using var client = new HttpClient(handler);
        var credentials = new AzureSpeechCredentialProvider(options, client, utcNow: () => now);
        var synthCalls = new List<(string Key, string Region, bool IsFallback)>();
        var synth = new AzureSpeechSynthesizer(
            credentials,
            (cred, _, _) =>
            {
                synthCalls.Add((cred.Key, cred.Region, cred.IsFallback));
                if (!cred.IsFallback)
                    throw new AzureSpeechCancellationException(CancellationErrorCode.AuthenticationFailure, "WebSocket upgrade failed: 401");
                return Task.FromResult(new AzureSpeechBatch(new byte[32_000], new Dictionary<string, ulong> { ["clip-0-start"] = 0 }));
            },
            (cred, _, write, bookmark, token) =>
            {
                synthCalls.Add((cred.Key, cred.Region, cred.IsFallback));
                if (!cred.IsFallback)
                    throw new AzureSpeechCancellationException(CancellationErrorCode.ConnectionFailure, "HTTP 401 Unauthorized");
                bookmark("clip-0-start", 0);
                return write([0xff, 0xf3], token).ContinueWith(_ => TimeSpan.FromSeconds(1), token);
            });

        var renderer = new AzureSpeechAudioRenderer(options, client, synth, directory, credentials);
        var voices = await renderer.GetVoicesAsync(CancellationToken.None);
        Assert(voices.Count == 2 && handler.F0VoicesCalls == 1 && handler.S0VoicesCalls == 1 && handler.StsCalls == 1,
            "Voices endpoint did not probe STS 403 and fall back to S0.");

        // Cooldown active: SynthesizeAsync should go straight to S0 without touching F0 or STS.
        var batch = await synth.SynthesizeAsync("<speak/>", CancellationToken.None);
        Assert(batch.Pcm.Length == 32_000 && synthCalls.Count == 1 && synthCalls[0] == (s0Key, "westus", true) && handler.StsCalls == 1,
            "Cooldown did not skip redundant F0 calls.");

        // Advance past 120s Retry-After cooldown: should retry F0 first, probe STS 403 again, then succeed with S0.
        now = now.AddSeconds(121);
        var streamedBytes = new MemoryStream();
        var duration = await synth.StreamAsync("<speak/>", (bytes, _) => { streamedBytes.Write(bytes); return Task.CompletedTask; }, (_, _) => { }, CancellationToken.None);
        Assert(duration == TimeSpan.FromSeconds(1) && streamedBytes.Length == 2 && synthCalls.Count == 3
            && synthCalls[1] == (f0Key, "eastus", false) && synthCalls[2] == (s0Key, "westus", true) && handler.StsCalls == 2,
            "Expired cooldown did not retry primary F0 first before falling back to S0.");

        // 2. Mid-stream failure after bytes already written must NOT retry with S0.
        now = now.AddHours(2);
        var midStreamSynth = new AzureSpeechSynthesizer(
            credentials,
            (_, _, _) => throw new NotSupportedException(),
            async (cred, _, write, _, token) =>
            {
                await write([1, 2, 3], token);
                throw new AzureSpeechCancellationException(CancellationErrorCode.Forbidden, "403");
            });
        try
        {
            await midStreamSynth.StreamAsync("<speak/>", (_, _) => Task.CompletedTask, (_, _) => { }, CancellationToken.None);
            throw new Exception("Mid-stream failure should not be retried or swallowed.");
        }
        catch (HeadlineAudioUnavailableException ex) when (ex.Code == "quota") { }

        // 3. STS 401 (bad primary key) or STS 429/200 must NOT fall back to S0.
        foreach (var nonQuotaSts in new[] { HttpStatusCode.Unauthorized, HttpStatusCode.TooManyRequests, HttpStatusCode.OK })
        {
            var strictHandler = new FallbackHttpHandler(f0Key, s0Key) { StsStatus = nonQuotaSts };
            using var strictClient = new HttpClient(strictHandler);
            var strictCreds = new AzureSpeechCredentialProvider(options, strictClient, utcNow: () => now);
            var strictRenderer = new AzureSpeechAudioRenderer(options, strictClient, synth, directory, strictCreds);
            try
            {
                await strictRenderer.GetVoicesAsync(CancellationToken.None);
                throw new Exception($"STS status {nonQuotaSts} should not fall back to S0.");
            }
            catch (HeadlineAudioUnavailableException ex) when (ex.Code == "voices")
            {
                Assert(strictHandler.S0VoicesCalls == 0 && !ex.ToString().Contains(f0Key) && !ex.ToString().Contains(s0Key),
                    $"Non-403 STS status {nonQuotaSts} triggered S0 fallback or leaked a key.");
            }
        }

        // 4. Background prewarming (even with Prewarm=true and FallbackKey set) must NEVER use paid S0 fallback.
        var bgHandler = new FallbackHttpHandler(f0Key, s0Key) { StsStatus = HttpStatusCode.Forbidden, RetryAfterSeconds = 120 };
        using var bgClient = new HttpClient(bgHandler);
        var bgOptions = Options.Create(new AzureSpeechOptions
        {
            Provider = "Azure",
            Prewarm = true,
            Key = f0Key,
            Region = "eastus",
            FallbackKey = s0Key,
            FallbackRegion = "westus",
        });
        var bgCreds = new AzureSpeechCredentialProvider(bgOptions, bgClient, utcNow: () => now);
        var bgSynthCalls = new List<bool>();
        var bgSynth = new AzureSpeechSynthesizer(
            bgCreds,
            (cred, _, _) =>
            {
                bgSynthCalls.Add(cred.IsFallback);
                if (!cred.IsFallback)
                    throw new AzureSpeechCancellationException(CancellationErrorCode.AuthenticationFailure, "401");
                return Task.FromResult(new AzureSpeechBatch(
                    Enumerable.Repeat((byte)1, 32_000).ToArray(),
                    new Dictionary<string, ulong> { ["clip-0-start"] = 0 }));
            },
            (_, _, _, _, _) => throw new NotSupportedException());
        var bgRenderer = new AzureSpeechAudioRenderer(bgOptions, bgClient, bgSynth, directory, bgCreds);
        var bgService = new HeadlineAudioService(bgRenderer);
        try
        {
            await bgService.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(["Background must not spend S0"], 3), CancellationToken.None);
            throw new Exception("Background preparation succeeded on S0 when F0 was quota-exceeded.");
        }
        catch (HeadlineAudioUnavailableException ex) when (ex.Code == "voices")
        {
            Assert(bgHandler.S0VoicesCalls == 0 && bgSynthCalls.Count == 0 && bgCreds.IsPrimaryQuotaExceeded,
                "Background preparation fell back to paid S0 or failed to record primary quota exhaustion.");
        }
        // Subsequent background call while quota cooldown is active returns false immediately without any network calls.
        var paused = await bgService.TryPrepareInBackgroundAsync(new HeadlineAudioRequest(["Background paused"], 3), CancellationToken.None);
        Assert(!paused && bgHandler.F0VoicesCalls == 1 && bgHandler.StsCalls == 1 && bgHandler.S0VoicesCalls == 0,
            "Background preparation did not pause while F0 quota cooldown was active.");
        // Meanwhile, foreground playback still uses S0 overflow seamlessly!
        var fgRecording = await bgService.GenerateAsync(new HeadlineAudioRequest(["Foreground listener plays"], 3), CancellationToken.None);
        Assert(HeadlineAudioHealthCheck.IsCompleteRecording(fgRecording, 1, 3) && bgHandler.S0VoicesCalls == 1 && bgSynthCalls.SequenceEqual([true]),
            "Foreground playback failed to use S0 overflow after background preparation detected F0 quota exhaustion.");

        // 5. Local monthly character cap on paid S0 fallback (persisted to disk, resets next UTC month, 0 blocks all S0).
        Assert(AzureSpeechCredentialProvider.CountBillableSsmlCharacters("<speak version='1.0'><voice name='en-NZ-MollyNeural'>Hello <break time='100ms'/>world.</voice></speak>")
            == "Hello <break time='100ms'/>world.".Length,
            "Billable SSML character counter did not strip outer <speak>/<voice> tags accurately.");

        var usageFile = Path.Combine(directory, "fallback-usage.json");
        var capNow = new DateTimeOffset(2026, 11, 29, 12, 0, 0, TimeSpan.Zero);
        var capHandler = new FallbackHttpHandler(f0Key, s0Key) { StsStatus = HttpStatusCode.Forbidden, RetryAfterSeconds = 3600 };
        using var capClient = new HttpClient(capHandler);
        var capOptions = Options.Create(new AzureSpeechOptions
        {
            Provider = "Azure",
            Key = f0Key,
            Region = "eastus",
            FallbackKey = s0Key,
            FallbackRegion = "westus",
            FallbackMonthlyCharacterLimit = 100,
        });
        var capCreds = new AzureSpeechCredentialProvider(capOptions, capClient, utcNow: () => capNow, usageFilePath: usageFile);
        var capS0Calls = 0;
        var capSynth = new AzureSpeechSynthesizer(
            capCreds,
            (cred, _, _) =>
            {
                if (!cred.IsFallback)
                    throw new AzureSpeechCancellationException(CancellationErrorCode.AuthenticationFailure, "401");
                capS0Calls++;
                return Task.FromResult(new AzureSpeechBatch(new byte[32_000], new Dictionary<string, ulong> { ["clip-0-start"] = 0 }));
            },
            (_, _, _, _, _) => throw new NotSupportedException());

        // First ~60-char SSML call falls back to S0, succeeds, and persists usage to disk.
        var sixtyChars = new string('x', 60);
        await capSynth.SynthesizeAsync($"<speak><voice name='en-NZ-MollyNeural'>{sixtyChars}</voice></speak>", CancellationToken.None);
        Assert(capS0Calls == 1 && File.Exists(usageFile) && capCreds.GetFallbackUsageSnapshot().UsedCharacters == 60,
            "First capped S0 synthesis did not record or persist 60 characters.");

        // Reopen credential provider (simulating IIS app-pool recycle) -> persisted 60 chars still enforced.
        var reopenedCreds = new AzureSpeechCredentialProvider(capOptions, capClient, utcNow: () => capNow, usageFilePath: usageFile);
        Assert(reopenedCreds.GetFallbackUsageSnapshot().UsedCharacters == 60, "Monthly S0 usage did not persist across provider restart.");
        var reopenedSynth = new AzureSpeechSynthesizer(
            reopenedCreds,
            (cred, _, _) =>
            {
                if (!cred.IsFallback)
                    throw new AzureSpeechCancellationException(CancellationErrorCode.AuthenticationFailure, "401");
                capS0Calls++;
                return Task.FromResult(new AzureSpeechBatch(new byte[32_000], new Dictionary<string, ulong> { ["clip-0-start"] = 0 }));
            },
            (_, _, _, _, _) => throw new NotSupportedException());

        try
        {
            await reopenedSynth.SynthesizeAsync($"<speak><voice name='en-NZ-MollyNeural'>{sixtyChars}</voice></speak>", CancellationToken.None);
            throw new Exception("Monthly S0 character cap did not block an over-budget request.");
        }
        catch (HeadlineAudioUnavailableException ex) when (ex.Code == "quota")
        {
            Assert(capS0Calls == 1, "Over-budget S0 request still called the synthesizer.");
        }

        // Advance clock to next UTC month -> monthly counter resets to 0 and S0 works again.
        capNow = new DateTimeOffset(2026, 12, 1, 0, 1, 0, TimeSpan.Zero);
        await reopenedSynth.SynthesizeAsync($"<speak><voice name='en-NZ-MollyNeural'>{sixtyChars}</voice></speak>", CancellationToken.None);
        Assert(capS0Calls == 2 && reopenedCreds.GetFallbackUsageSnapshot().UsedCharacters == 60 && reopenedCreds.GetFallbackUsageSnapshot().Month == "2026-12",
            "Monthly S0 character counter did not reset at the start of the new UTC month.");

        // Limit = 0 hard-blocks all paid S0 fallback immediately.
        var zeroOptions = Options.Create(new AzureSpeechOptions
        {
            Provider = "Azure",
            Key = f0Key,
            Region = "eastus",
            FallbackKey = s0Key,
            FallbackMonthlyCharacterLimit = 0,
        });
        var zeroCreds = new AzureSpeechCredentialProvider(zeroOptions, capClient, utcNow: () => capNow);
        var zeroSynth = new AzureSpeechSynthesizer(
            zeroCreds,
            (cred, _, _) =>
            {
                if (!cred.IsFallback)
                    throw new AzureSpeechCancellationException(CancellationErrorCode.AuthenticationFailure, "401");
                capS0Calls++;
                return Task.FromResult(new AzureSpeechBatch([], new Dictionary<string, ulong>()));
            },
            (_, _, _, _, _) => throw new NotSupportedException());
        try
        {
            await zeroSynth.SynthesizeAsync("<speak><voice name='en-NZ-MollyNeural'>Hi</voice></speak>", CancellationToken.None);
            throw new Exception("FallbackMonthlyCharacterLimit = 0 did not block S0 fallback.");
        }
        catch (HeadlineAudioUnavailableException ex) when (ex.Code == "quota")
        {
            Assert(capS0Calls == 2, "FallbackMonthlyCharacterLimit = 0 still invoked S0.");
        }
    }

    private sealed class FallbackHttpHandler(string f0Key, string s0Key) : HttpMessageHandler
    {
        public HttpStatusCode StsStatus = HttpStatusCode.Forbidden;
        public int RetryAfterSeconds = 120;
        public int F0VoicesCalls, S0VoicesCalls, StsCalls;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var key = request.Headers.TryGetValues("Ocp-Apim-Subscription-Key", out var values) ? values.FirstOrDefault() : "";
            if (request.RequestUri?.AbsolutePath == "/sts/v1.0/issueToken")
            {
                StsCalls++;
                Assert(key == f0Key && request.RequestUri.Host == "eastus.api.cognitive.microsoft.com", "STS probe must use the primary F0 key and region.");
                var resp = new HttpResponseMessage(StsStatus);
                if (StsStatus == HttpStatusCode.Forbidden)
                {
                    resp.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(RetryAfterSeconds));
                }
                return Task.FromResult(resp);
            }

            if (request.RequestUri?.AbsolutePath == "/cognitiveservices/voices/list")
            {
                if (key == f0Key)
                {
                    F0VoicesCalls++;
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
                }
                if (key == s0Key)
                {
                    S0VoicesCalls++;
                    Assert(request.RequestUri.Host == "westus.tts.speech.microsoft.com", "Fallback voices call did not use FallbackRegion.");
                    var data = new[]
                    {
                        new { ShortName = "en-NZ-MollyNeural", Locale = "en-NZ", DisplayName = "Molly", Gender = "Female", VoiceType = "Neural", Status = "GA" },
                        new { ShortName = "zh-TW-HsiaoChenNeural", Locale = "zh-TW", DisplayName = "HsiaoChen", Gender = "Female", VoiceType = "Neural", Status = "GA" },
                    };
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(data)) });
                }
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
        }
    }

}
