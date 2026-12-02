using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Threading.Channels;
using Microsoft.CognitiveServices.Speech;
using Microsoft.Extensions.Options;

namespace Signal.Server.Services;

internal sealed record AzureSpeechBatch(byte[] Pcm, IReadOnlyDictionary<string, ulong> Bookmarks);
internal interface IAzureSpeechSynthesizer
{
    Task<AzureSpeechBatch> SynthesizeAsync(string ssml, CancellationToken cancellationToken);
}

internal interface IAzureSpeechStreamer
{
    Task<TimeSpan> StreamAsync(string ssml, Func<byte[], CancellationToken, Task> write, Action<string, ulong> bookmark, CancellationToken token);
}

internal sealed class AzureSpeechSynthesizer(
    IOptions<AzureSpeechOptions> options, PaidApiBudget? budget = null, PaidApiAccess? access = null,
    IHttpClientFactory? clients = null)
    : IAzureSpeechSynthesizer, IAzureSpeechStreamer
{
    internal const string TokenClientName = "AzureSpeechToken";
    private long quotaRetryAt;
    private static HeadlineAudioUnavailableException QuotaFailure() =>
        new("quota", "Azure's Speech allowance or request limit has been reached. Wait a minute and try again, or use Browser voice.");

    private async Task CheckQuotaAsync(string ssml, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (access is not null && !await access.CanUseAsync(PaidApiFeature.RecordedAudio, token))
            throw new HeadlineAudioUnavailableException("access", PaidApiAccess.DeniedMessage);
        if (Environment.TickCount64 < Interlocked.Read(ref quotaRetryAt)) throw QuotaFailure();
        if (budget is null) return;
        var limits = budget.Limits(PaidApi.SpeechSynthesis);
        // Count the full generated SSML as a conservative upper bound.
        if (Encoding.UTF8.GetByteCount(ssml) > limits.MaxRequestBytes
            || !budget.TryReserve(PaidApi.SpeechSynthesis, ssml.Length, limits, out _))
            throw new HeadlineAudioUnavailableException("quota", "Signal's Azure narration limit has been reached. Use Browser voice or try again later.");
    }

    public Task<TimeSpan> StreamAsync(string ssml, Func<byte[], CancellationToken, Task> write, Action<string, ulong> bookmark, CancellationToken token)
    {
        var settings = options.Value;
        settings.Validate();
        return StreamWithReconnectAsync(async (reconnect, output) =>
        {
            await CheckQuotaAsync(ssml, token);
            var config = reconnect && clients is not null
                ? SpeechConfig.FromAuthorizationToken(await RequestTokenAsync(clients, settings, token), settings.Region)
                : SpeechConfig.FromSubscription(settings.Key, settings.Region);
            return await StreamAttemptAsync(config, ssml, output, bookmark, token);
        }, write, token);
    }

    internal static async Task<TimeSpan> StreamWithReconnectAsync(
        Func<bool, Func<byte[], CancellationToken, Task>, Task<TimeSpan>> attempt,
        Func<byte[], CancellationToken, Task> write, CancellationToken token)
    {
        var sentAudio = false;
        Task TrackFirstAudio(byte[] bytes, CancellationToken cancellation)
        {
            sentAudio |= bytes.Length > 0;
            return write(bytes, cancellation);
        }

        try { return await attempt(false, TrackFirstAudio); }
        catch (HeadlineAudioUnavailableException error) when (!sentAudio && !token.IsCancellationRequested
            && error.Code is "authentication" or "connection")
        {
            // Replaying a batch after any MP3 bytes would duplicate audio.
            return await attempt(true, write);
        }
    }

    internal async Task<string> RequestTokenAsync(IHttpClientFactory factory, AzureSpeechOptions settings, CancellationToken token)
    {
        using var client = factory.CreateClient(TokenClientName);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"https://{settings.Region}.api.cognitive.microsoft.com/sts/v1.0/issueToken")
            { Content = new ByteArrayContent([]) };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/x-www-form-urlencoded");
        request.Headers.Add("Ocp-Apim-Subscription-Key", settings.Key);
        using var response = await client.SendAsync(request, token);
        if (response.StatusCode == HttpStatusCode.TooManyRequests
            || (response.StatusCode == HttpStatusCode.Forbidden
                && (await response.Content.ReadAsStringAsync(token)).Contains("quota", StringComparison.OrdinalIgnoreCase)))
            throw SetQuotaCooldown();
        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            throw new HeadlineAudioUnavailableException("authentication", "Azure rejected the Speech token request. Check the resource key, region and allowance.");
        if (response.IsSuccessStatusCode)
        {
            var authorization = (await response.Content.ReadAsStringAsync(token)).Trim();
            if (authorization.Length > 0) return authorization;
        }
        throw new HeadlineAudioUnavailableException("connection", "Azure could not reconnect recorded speech. Please try again or use Browser voice.");
    }

    private async Task<TimeSpan> StreamAttemptAsync(SpeechConfig config, string ssml, Func<byte[], CancellationToken, Task> write,
        Action<string, ulong> bookmark, CancellationToken token)
    {
        config.SetSpeechSynthesisOutputFormat(SpeechSynthesisOutputFormat.Audio16Khz32KBitRateMonoMp3);
        using var synth = new SpeechSynthesizer(config, null);
        using var abort = CancellationTokenSource.CreateLinkedTokenSource(token);
        // Azure can deliver many tiny MP3 fragments in a burst. Limit queued
        // bytes rather than fragment count so normal browser backpressure does
        // not cancel synthesis after only a few kilobytes of audio.
        var chunks = Channel.CreateUnbounded<byte[]>(new UnboundedChannelOptions { SingleReader = true });
        var marks = new ConcurrentQueue<(string Text, ulong Offset)>();
        long queuedBytes = 0;
        synth.BookmarkReached += (_, args) => marks.Enqueue((args.Text, args.AudioOffset));
        synth.Synthesizing += (_, args) =>
        {
            var bytes = args.Result.AudioData;
            if (bytes.Length == 0) return;
            if (Interlocked.Add(ref queuedBytes, bytes.Length) > 2 * 1024 * 1024 || !chunks.Writer.TryWrite(bytes))
            {
                Interlocked.Add(ref queuedBytes, -bytes.Length);
                chunks.Writer.TryComplete(new HeadlineAudioUnavailableException("stream", "The audio connection is too slow. Try again or prepare a recording."));
                abort.Cancel();
            }
        };
        var duration = TimeSpan.Zero;
        async Task ProduceAsync()
        {
            try
            {
                using var result = await SpeakAsync(synth, ssml, abort.Token);
                EnsureCompleted(result);
                duration = result.AudioDuration;
                chunks.Writer.TryComplete();
            }
            catch (Exception exception) { chunks.Writer.TryComplete(exception); }
        }
        var producing = ProduceAsync();
        try
        {
            await foreach (var chunk in chunks.Reader.ReadAllAsync(token))
            {
                Interlocked.Add(ref queuedBytes, -chunk.Length);
                PublishMarks();
                await write(chunk, token);
            }
            await producing;
            if (duration > TimeSpan.Zero) PublishMarks();
            return duration;
        }
        finally { abort.Cancel(); await producing; }

        void PublishMarks()
        {
            // Keep bookmark events from a failed attempt private until audio is sent.
            while (marks.TryDequeue(out var mark)) bookmark(mark.Text, mark.Offset);
        }
    }

    public Task<AzureSpeechBatch> SynthesizeAsync(string ssml, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        settings.Validate();
        return SynthesizeWithReconnectAsync(async reconnect =>
        {
            await CheckQuotaAsync(ssml, cancellationToken);
            var config = reconnect && clients is not null
                ? SpeechConfig.FromAuthorizationToken(await RequestTokenAsync(clients, settings, cancellationToken), settings.Region)
                : SpeechConfig.FromSubscription(settings.Key, settings.Region);
            return await SynthesizeAttemptAsync(config, ssml, cancellationToken);
        }, cancellationToken);
    }

    internal static async Task<AzureSpeechBatch> SynthesizeWithReconnectAsync(
        Func<bool, Task<AzureSpeechBatch>> attempt, CancellationToken token)
    {
        try { return await attempt(false); }
        catch (HeadlineAudioUnavailableException error) when (!token.IsCancellationRequested
            && error.Code is "authentication" or "connection")
        {
            return await attempt(true);
        }
    }

    private async Task<AzureSpeechBatch> SynthesizeAttemptAsync(SpeechConfig config, string ssml, CancellationToken cancellationToken)
    {
        config.SetSpeechSynthesisOutputFormat(SpeechSynthesisOutputFormat.Raw16Khz16BitMonoPcm);
        // A null output collects PCM without playing anything on the IIS server.
        using var synth = new SpeechSynthesizer(config, null);
        var bookmarks = new ConcurrentDictionary<string, ulong>();
        synth.BookmarkReached += (_, args) => bookmarks.TryAdd(args.Text, args.AudioOffset);
        using var result = await SpeakAsync(synth, ssml, cancellationToken);
        EnsureCompleted(result);
        return new AzureSpeechBatch(result.AudioData, bookmarks);
    }

    private void EnsureCompleted(SpeechSynthesisResult result)
    {
        if (result.Reason != ResultReason.SynthesizingAudioCompleted)
        {
            var details = SpeechSynthesisCancellationDetails.FromResult(result);
            // Azure error details can contain request data. Return only a safe diagnosis.
            if (details.ErrorCode == CancellationErrorCode.TooManyRequests ||
                details.ErrorDetails?.Contains("quota", StringComparison.OrdinalIgnoreCase) == true)
                throw SetQuotaCooldown();
            throw details.ErrorCode switch
            {
                CancellationErrorCode.AuthenticationFailure => new HeadlineAudioUnavailableException("authentication", "Azure rejected the Speech key or region. Check the server Speech configuration."),
                CancellationErrorCode.ConnectionFailure => new HeadlineAudioUnavailableException("connection", "Azure's Speech connection was interrupted. Please try again or use Browser voice."),
                _ => new HeadlineAudioUnavailableException("azure", "Azure could not prepare this recording. Please try again or use Browser voice."),
            };
        }
    }

    private HeadlineAudioUnavailableException SetQuotaCooldown()
    {
        Interlocked.Exchange(ref quotaRetryAt, Environment.TickCount64 + 60_000);
        return QuotaFailure();
    }

    private static async Task<SpeechSynthesisResult> SpeakAsync(SpeechSynthesizer synth, string ssml, CancellationToken token)
    {
        try { return await synth.SpeakSsmlAsync(ssml).WaitAsync(token); }
        catch (OperationCanceledException)
        {
            try { await synth.StopSpeakingAsync().WaitAsync(TimeSpan.FromSeconds(3)); }
            catch { /* Disposing the synthesizer below also closes the cloud connection. */ }
            throw;
        }
    }
}
