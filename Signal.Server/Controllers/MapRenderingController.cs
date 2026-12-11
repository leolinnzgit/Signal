using System.Net;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;
using Microsoft.Net.Http.Headers;

namespace Signal.Server.Controllers;

[ApiController, Authorize, Route("api/maps/render")]
[EnableRateLimiting("account")]
public sealed class MapRenderingController(
    IHttpClientFactory clients, IOptions<Services.AzureMapsOptions> maps) : ControllerBase
{
    internal const string ClientName = "azure-map-rendering";
    private static readonly HashSet<string> ContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "application/json", "application/geo+json", "application/vnd.mapbox-tilejson",
        "application/octet-stream", "binary/octet-stream", "application/x-protobuf", "application/protobuf",
        "application/pbf", "application/vnd.mapbox-vector-tile", "image/pbf",
        "image/png", "image/jpeg", "image/webp", "font/woff", "font/woff2"
    };

    [HttpGet("{**asset}")]
    public async Task<IActionResult> Get(string asset, CancellationToken token)
    {
        if (!maps.Value.Enabled || !ValidAsset(asset)) return NotFound();
        if (Request.QueryString.Value?.Length > 2_048 || Request.Query.ContainsKey("callback"))
            return BadRequest();

        var query = QueryString.Create(Request.Query.Where(pair =>
            !pair.Key.Equals("subscription-key", StringComparison.OrdinalIgnoreCase)));
        using var client = clients.CreateClient(ClientName);
        var path = string.Join('/', asset.Split('/').Select(Uri.EscapeDataString));
        using var request = new HttpRequestMessage(HttpMethod.Get, "https://atlas.microsoft.com/" + path + query);
        request.Headers.Add("subscription-key", maps.Value.SubscriptionKey.Trim());
        try
        {
            using var upstream = await client.SendAsync(request, token);
            if (!upstream.IsSuccessStatusCode)
            {
                if (upstream.Headers.RetryAfter is { } retryAfter)
                    Response.Headers.RetryAfter = retryAfter.ToString();
                return StatusCode((int)upstream.StatusCode is 403 or 404 or 429 ? (int)upstream.StatusCode : 502);
            }

            if (upstream.StatusCode == HttpStatusCode.NoContent)
            {
                Response.Headers[HeaderNames.XContentTypeOptions] = "nosniff";
                var noContentCache = upstream.Headers.CacheControl;
                if (noContentCache is not null)
                {
                    noContentCache.Public = false;
                    noContentCache.Private = true;
                    Response.Headers.CacheControl = noContentCache.ToString();
                }
                return NoContent();
            }

            var mediaType = upstream.Content.Headers.ContentType?.MediaType;
            if (mediaType is null || !ContentTypes.Contains(mediaType)) return StatusCode(502);
            Response.Headers[HeaderNames.XContentTypeOptions] = "nosniff";
            var cache = upstream.Headers.CacheControl;
            if (cache is not null)
            {
                cache.Public = false;
                cache.Private = true;
                Response.Headers.CacheControl = cache.ToString();
            }
            return File(await upstream.Content.ReadAsByteArrayAsync(token), mediaType);
        }
        catch (Exception error) when (!token.IsCancellationRequested && error is HttpRequestException or OperationCanceledException)
        {
            return StatusCode(503);
        }
    }

    internal static bool ValidAsset(string? asset)
    {
        if (string.IsNullOrEmpty(asset) || asset.Length > 200
            || asset.Any(character => !char.IsAsciiLetterOrDigit(character) && character is not ('/' or '_' or '-' or '.' or ',' or ' ' or '@'))
            || asset.Split('/').Any(segment => segment is "" or "." or ".."))
            return false;

        var segments = asset.Split('/', 3);
        return segments.Length >= 2 && segments[0] switch
        {
            "map" => segments[1] is "tile" or "tileset" or "tiles" or "style" or "styles" or "attribution" or "copyright",
            "styling" => segments[1] is "styles" or "sprite" or "sprites" or "glyph" or "glyphs" or "font" or "fonts",
            "traffic" => asset is "traffic/flow/tile/pbf" or "traffic/incident/tile/pbf",
            _ => false
        };
    }
}
