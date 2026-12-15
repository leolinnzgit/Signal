using System.Net;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

namespace Signal.Server.Controllers;

[ApiController]
[EnableRateLimiting("account")]
[ResponseCache(Location = ResponseCacheLocation.None, NoStore = true)]
public sealed class ReadingCollectionsController(
    SignalDbContext database,
    UserManager<ApplicationUser> userManager) : ControllerBase
{
    public const int MaxOwnedCollections = 50;
    public const int MaxItemsPerCollection = 200;
    private static readonly string[] AllowedRoles = ["editor", "viewer"];

    [HttpGet("api/collections")]
    [Authorize]
    public async Task<IActionResult> List(CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var memberRows = await database.ReadingCollectionMembers
            .AsNoTracking()
            .Where(m => m.UserId == userId)
            .ToArrayAsync(cancellationToken);
        var sharedIds = memberRows.Select(m => m.CollectionId).Distinct(StringComparer.Ordinal).ToArray();

        var collections = await database.ReadingCollections
            .AsNoTracking()
            .Where(c => c.OwnerUserId == userId || sharedIds.Contains(c.Id))
            .OrderByDescending(c => c.UpdatedAtUtc)
            .ToArrayAsync(cancellationToken);

        var collectionIds = collections.Select(c => c.Id).ToArray();
        var itemCounts = collectionIds.Length == 0
            ? new Dictionary<string, int>(StringComparer.Ordinal)
            : await database.ReadingCollectionItems
                .AsNoTracking()
                .Where(i => collectionIds.Contains(i.CollectionId))
                .GroupBy(i => i.CollectionId)
                .Select(g => new { CollectionId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(x => x.CollectionId, x => x.Count, cancellationToken);

        var allMembers = collectionIds.Length == 0
            ? []
            : await database.ReadingCollectionMembers
                .AsNoTracking()
                .Where(m => collectionIds.Contains(m.CollectionId))
                .ToArrayAsync(cancellationToken);

        var friendIds = await LoadAcceptedFriendIdsAsync(userId, cancellationToken);
        var userIdsToLoad = collections.Select(c => c.OwnerUserId)
            .Concat(allMembers.Select(m => m.UserId))
            .Concat(friendIds)
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        var usersById = userIdsToLoad.Length == 0
            ? new Dictionary<string, ApplicationUser>(StringComparer.Ordinal)
            : await database.Users.AsNoTracking()
                .Where(u => userIdsToLoad.Contains(u.Id))
                .ToDictionaryAsync(u => u.Id, StringComparer.Ordinal, cancellationToken);

        var roleByCollection = memberRows.ToDictionary(m => m.CollectionId, m => m.Role, StringComparer.Ordinal);
        var origin = GetPublicOrigin();

        var summaries = collections.Select(c =>
        {
            var isOwner = c.OwnerUserId == userId;
            var role = isOwner ? "owner" : roleByCollection.GetValueOrDefault(c.Id, "viewer");
            var ownerName = usersById.TryGetValue(c.OwnerUserId, out var ownerUser)
                ? CommentsController.PublicName(ownerUser)
                : "Signal User";
            var memberList = allMembers
                .Where(m => m.CollectionId == c.Id)
                .Select(m => ToMemberDto(m, usersById))
                .ToArray();
            var shareUrl = !string.IsNullOrWhiteSpace(c.ShareSlug)
                ? $"{origin}/shared/collections/{c.ShareSlug}"
                : null;
            return new CollectionSummaryDto(
                c.Id,
                c.Name,
                c.Description,
                c.Emoji,
                isOwner,
                isOwner || role == "editor",
                role,
                ownerName,
                itemCounts.GetValueOrDefault(c.Id),
                memberList,
                shareUrl,
                DateTime.SpecifyKind(c.UpdatedAtUtc, DateTimeKind.Utc));
        }).ToArray();

        var friends = friendIds
            .Where(usersById.ContainsKey)
            .Select(fid => new CollaboratorFriendDto(
                fid,
                CommentsController.PublicName(usersById[fid]),
                $"/api/social/users/{Uri.EscapeDataString(fid)}/photo"))
            .OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        return Ok(new CollectionsOverviewResponse(summaries, friends));
    }

    [HttpGet("api/collections/{id}")]
    [Authorize]
    public async Task<IActionResult> GetDetail(string id, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var (collection, role) = await FindAccessibleCollectionAsync(id, userId, cancellationToken);
        if (collection is null || role is null) return NotFound(new { error = "That reading list was not found." });

        return Ok(await BuildDetailResponseAsync(collection, userId, role, cancellationToken));
    }

    [HttpPost("api/collections")]
    [Authorize]
    public async Task<IActionResult> Create(
        [FromBody] CreateCollectionRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var name = NormalizeName(request?.Name);
        if (name.Length < 2)
            return BadRequest(new { error = "Give your reading list a name (at least 2 characters)." });

        var ownedCount = await database.ReadingCollections.CountAsync(c => c.OwnerUserId == userId, cancellationToken);
        if (ownedCount >= MaxOwnedCollections)
            return BadRequest(new { error = $"You can create up to {MaxOwnedCollections} reading lists." });

        var now = DateTime.UtcNow;
        var collection = new ReadingCollection
        {
            Id = Guid.NewGuid().ToString("N"),
            OwnerUserId = userId,
            Name = name,
            Description = NormalizeDescription(request?.Description),
            Emoji = NormalizeEmoji(request?.Emoji),
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
        };
        database.ReadingCollections.Add(collection);
        await database.SaveChangesAsync(cancellationToken);

        return StatusCode(
            StatusCodes.Status201Created,
            await BuildDetailResponseAsync(collection, userId, "owner", cancellationToken));
    }

    [HttpPatch("api/collections/{id}")]
    [Authorize]
    public async Task<IActionResult> Update(
        string id,
        [FromBody] UpdateCollectionRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Provide an update." });

        var collection = await database.ReadingCollections
            .SingleOrDefaultAsync(c => c.Id == id, cancellationToken);
        if (collection is null) return NotFound(new { error = "That reading list was not found." });
        if (collection.OwnerUserId != userId) return Forbid();

        if (request.Name is not null)
        {
            var name = NormalizeName(request.Name);
            if (name.Length < 2)
                return BadRequest(new { error = "Reading list name must be at least 2 characters." });
            collection.Name = name;
        }
        if (request.Description is not null)
            collection.Description = NormalizeDescription(request.Description);
        if (request.Emoji is not null)
            collection.Emoji = NormalizeEmoji(request.Emoji);

        if (request.EnablePublicShare.HasValue)
        {
            if (request.EnablePublicShare.Value)
                collection.ShareSlug ??= Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(12));
            else
                collection.ShareSlug = null;
        }

        collection.UpdatedAtUtc = DateTime.UtcNow;
        await database.SaveChangesAsync(cancellationToken);
        return Ok(await BuildDetailResponseAsync(collection, userId, "owner", cancellationToken));
    }

    [HttpDelete("api/collections/{id}")]
    [Authorize]
    public async Task<IActionResult> DeleteOrLeave(string id, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var collection = await database.ReadingCollections
            .SingleOrDefaultAsync(c => c.Id == id, cancellationToken);
        if (collection is null) return NotFound(new { error = "That reading list was not found." });

        if (collection.OwnerUserId == userId)
        {
            database.ReadingCollections.Remove(collection);
            await database.SaveChangesAsync(cancellationToken);
            return NoContent();
        }

        var left = await database.ReadingCollectionMembers
            .Where(m => m.CollectionId == id && m.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);
        return left > 0 ? NoContent() : Forbid();
    }

    [HttpPost("api/collections/{id}/members")]
    [Authorize]
    public async Task<IActionResult> AddMember(
        string id,
        [FromBody] AddCollectionMemberRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (request is null || string.IsNullOrWhiteSpace(request.FriendUserId))
            return BadRequest(new { error = "Choose a friend to invite." });

        var collection = await database.ReadingCollections
            .SingleOrDefaultAsync(c => c.Id == id, cancellationToken);
        if (collection is null) return NotFound(new { error = "That reading list was not found." });
        if (collection.OwnerUserId != userId) return Forbid();

        var friendId = request.FriendUserId.Trim();
        if (friendId == userId)
            return BadRequest(new { error = "You already own this reading list." });

        var role = (request.Role ?? "editor").Trim().ToLowerInvariant();
        if (!AllowedRoles.Contains(role, StringComparer.Ordinal))
            return BadRequest(new { error = "Collaborator role must be editor or viewer." });

        var friendIds = await LoadAcceptedFriendIdsAsync(userId, cancellationToken);
        if (!friendIds.Contains(friendId, StringComparer.Ordinal))
            return StatusCode(StatusCodes.Status403Forbidden, new { error = "You can only share reading lists with accepted Signal friends." });

        var existing = await database.ReadingCollectionMembers
            .SingleOrDefaultAsync(m => m.CollectionId == id && m.UserId == friendId, cancellationToken);
        var now = DateTime.UtcNow;

        if (existing is null)
        {
            database.ReadingCollectionMembers.Add(new ReadingCollectionMember
            {
                CollectionId = id,
                UserId = friendId,
                Role = role,
                AddedByUserId = userId,
                CreatedAtUtc = now,
            });
            database.DirectMessages.Add(new DirectMessage
            {
                SenderUserId = userId,
                RecipientUserId = friendId,
                Body = $"{collection.Emoji} Shared reading list “{collection.Name}” with you ({role}).",
                CreatedAtUtc = now,
            });
        }
        else
        {
            existing.Role = role;
        }

        collection.UpdatedAtUtc = now;
        await database.SaveChangesAsync(cancellationToken);
        return Ok(await BuildDetailResponseAsync(collection, userId, "owner", cancellationToken));
    }

    [HttpDelete("api/collections/{id}/members/{memberUserId}")]
    [Authorize]
    public async Task<IActionResult> RemoveMember(string id, string memberUserId, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var collection = await database.ReadingCollections
            .SingleOrDefaultAsync(c => c.Id == id, cancellationToken);
        if (collection is null) return NotFound();
        if (collection.OwnerUserId != userId && memberUserId != userId) return Forbid();

        await database.ReadingCollectionMembers
            .Where(m => m.CollectionId == id && m.UserId == memberUserId)
            .ExecuteDeleteAsync(cancellationToken);
        collection.UpdatedAtUtc = DateTime.UtcNow;
        await database.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpPost("api/collections/{id}/items")]
    [Authorize]
    public async Task<IActionResult> AddItem(
        string id,
        [FromBody] AddCollectionItemRequest? request,
        CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();
        if (request is null) return BadRequest(new { error = "Provide story details." });

        var (collection, role) = await FindAccessibleCollectionAsync(id, userId, cancellationToken, trackCollection: true);
        if (collection is null || role is null) return NotFound(new { error = "That reading list was not found." });
        if (role is not ("owner" or "editor"))
            return StatusCode(StatusCodes.Status403Forbidden, new { error = "You have view-only access to this reading list." });

        var rawUrl = (request.Url ?? "").Trim();
        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out var parsedUri) || parsedUri.Scheme is not ("http" or "https"))
            return BadRequest(new { error = "A valid http or https story link is required." });

        var normalizedUrl = ArticleIdentity.NormalizeUrl(parsedUri.AbsoluteUri) ?? parsedUri.AbsoluteUri;
        var title = (request.Title ?? "").Trim();
        if (title.Length == 0) title = normalizedUrl;
        if (title.Length > 500) title = title[..500];
        var source = (request.Source ?? "").Trim();
        if (source.Length > 256) source = source[..256];
        var summary = (request.Summary ?? "").Trim();
        if (summary.Length > 2000) summary = summary[..2000];
        var imageUrl = (request.ImageUrl ?? "").Trim();
        if (imageUrl.Length > 2048) imageUrl = "";
        var note = (request.Note ?? "").Trim();
        if (note.Length > 600) note = note[..600];

        var existing = await database.ReadingCollectionItems
            .SingleOrDefaultAsync(i => i.CollectionId == id && i.ArticleUrl == normalizedUrl, cancellationToken);
        var now = DateTime.UtcNow;

        if (existing is not null)
        {
            if (request.Note is not null) existing.Note = note;
            if (title.Length > 0) existing.ArticleTitle = title;
            if (source.Length > 0) existing.ArticleSource = source;
            if (summary.Length > 0) existing.Summary = summary;
            collection.UpdatedAtUtc = now;
            await database.SaveChangesAsync(cancellationToken);
            return Ok(await BuildDetailResponseAsync(collection, userId, role, cancellationToken));
        }

        var count = await database.ReadingCollectionItems.CountAsync(i => i.CollectionId == id, cancellationToken);
        if (count >= MaxItemsPerCollection)
            return BadRequest(new { error = $"Each reading list can hold up to {MaxItemsPerCollection} stories." });

        database.ReadingCollectionItems.Add(new ReadingCollectionItem
        {
            CollectionId = id,
            AddedByUserId = userId,
            ArticleUrl = normalizedUrl,
            ArticleTitle = title,
            ArticleSource = source,
            Summary = summary,
            ImageUrl = imageUrl,
            Note = note,
            Position = count,
            CreatedAtUtc = now,
        });
        collection.UpdatedAtUtc = now;
        await database.SaveChangesAsync(cancellationToken);
        return StatusCode(
            StatusCodes.Status201Created,
            await BuildDetailResponseAsync(collection, userId, role, cancellationToken));
    }

    [HttpDelete("api/collections/{id}/items/{itemId:long}")]
    [Authorize]
    public async Task<IActionResult> RemoveItem(string id, long itemId, CancellationToken cancellationToken)
    {
        var userId = userManager.GetUserId(User);
        if (userId is null) return Unauthorized();

        var (collection, role) = await FindAccessibleCollectionAsync(id, userId, cancellationToken, trackCollection: true);
        if (collection is null || role is null) return NotFound();
        if (role is not ("owner" or "editor")) return Forbid();

        var deleted = await database.ReadingCollectionItems
            .Where(i => i.CollectionId == id && i.Id == itemId)
            .ExecuteDeleteAsync(cancellationToken);
        if (deleted == 0) return NotFound();

        collection.UpdatedAtUtc = DateTime.UtcNow;
        await database.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpGet("/shared/collections/{slug}")]
    [AllowAnonymous]
    public async Task<IActionResult> ViewPublicDigest(string slug, CancellationToken cancellationToken)
    {
        Response.Headers.CacheControl = "private, no-store";
        Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        Response.Headers.XContentTypeOptions = "nosniff";

        if (string.IsNullOrWhiteSpace(slug) || slug.Length != 24 || !slug.All(char.IsAsciiHexDigit))
            return NotFound();

        var collection = await database.ReadingCollections
            .AsNoTracking()
            .SingleOrDefaultAsync(c => c.ShareSlug == slug.ToLowerInvariant(), cancellationToken);
        if (collection is null) return NotFound();

        var owner = await database.Users.AsNoTracking()
            .SingleOrDefaultAsync(u => u.Id == collection.OwnerUserId, cancellationToken);
        var curator = owner is not null ? CommentsController.PublicName(owner) : "Signal Reader";

        var items = await database.ReadingCollectionItems
            .AsNoTracking()
            .Where(i => i.CollectionId == collection.Id)
            .OrderByDescending(i => i.CreatedAtUtc)
            .ToArrayAsync(cancellationToken);

        var html = RenderDigestHtml(collection, curator, items);
        return Content(html, "text/html; charset=utf-8");
    }

    public static string RenderDigestHtml(
        ReadingCollection collection,
        string curator,
        IReadOnlyList<ReadingCollectionItem> items)
    {
        static string E(string? s) => WebUtility.HtmlEncode(s ?? "");
        var sb = new StringBuilder();
        sb.AppendLine("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">");
        sb.AppendLine("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">");
        sb.AppendLine("<meta name=\"robots\" content=\"noindex, nofollow\">");
        sb.AppendLine($"<title>{E(collection.Name)} — Signal Reading List</title>");
        sb.AppendLine("<style>");
        sb.AppendLine("body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f0e7;color:#171815;margin:0;padding:2rem 1rem;line-height:1.5}");
        sb.AppendLine("main{max-width:680px;margin:0 auto}header{margin-bottom:1.8rem;border-bottom:1px solid rgba(23,24,21,.15);padding-bottom:1rem}");
        sb.AppendLine(".kicker{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;opacity:.7;margin:0}");
        sb.AppendLine("h1{margin:.25rem 0 .4rem;font-size:1.75rem}article{background:#fbf9f4;border:1px solid rgba(23,24,21,.12);border-radius:14px;padding:1rem 1.15rem;margin-bottom:.85rem}");
        sb.AppendLine("article h2{margin:.2rem 0 .4rem;font-size:1.1rem}article a{color:#171815;text-decoration:none}article a:hover{text-decoration:underline}");
        sb.AppendLine(".meta{font-size:.78rem;opacity:.7}.note{background:rgba(23,24,21,.06);border-radius:8px;padding:.45rem .65rem;font-size:.86rem;margin-top:.5rem}");
        sb.AppendLine("</style></head><body><main>");
        sb.AppendLine("<header><p class=\"kicker\">Signal Shared Reading List</p>");
        sb.AppendLine($"<h1>{E(collection.Emoji)} {E(collection.Name)}</h1>");
        if (!string.IsNullOrWhiteSpace(collection.Description))
            sb.AppendLine($"<p>{E(collection.Description)}</p>");
        sb.AppendLine($"<p class=\"meta\">Curated by {E(curator)} · {items.Count} {(items.Count == 1 ? "story" : "stories")}</p></header>");

        if (items.Count == 0)
        {
            sb.AppendLine("<p>No stories have been added to this list yet.</p>");
        }
        else
        {
            foreach (var item in items)
            {
                var safeHref = Uri.TryCreate(item.ArticleUrl, UriKind.Absolute, out var u) && u.Scheme is ("http" or "https")
                    ? E(u.AbsoluteUri)
                    : "#";
                sb.AppendLine("<article>");
                if (!string.IsNullOrWhiteSpace(item.ArticleSource))
                    sb.AppendLine($"<div class=\"meta\">{E(item.ArticleSource)}</div>");
                sb.AppendLine($"<h2><a href=\"{safeHref}\" target=\"_blank\" rel=\"noopener noreferrer\">{E(item.ArticleTitle)} ↗</a></h2>");
                if (!string.IsNullOrWhiteSpace(item.Summary))
                    sb.AppendLine($"<p>{E(item.Summary)}</p>");
                if (!string.IsNullOrWhiteSpace(item.Note))
                    sb.AppendLine($"<div class=\"note\">📝 {E(item.Note)}</div>");
                sb.AppendLine("</article>");
            }
        }
        sb.AppendLine("</main></body></html>");
        return sb.ToString();
    }

    private async Task<(ReadingCollection? Collection, string? Role)> FindAccessibleCollectionAsync(
        string id,
        string userId,
        CancellationToken cancellationToken,
        bool trackCollection = false)
    {
        var query = trackCollection ? database.ReadingCollections : database.ReadingCollections.AsNoTracking();
        var collection = await query.SingleOrDefaultAsync(c => c.Id == id, cancellationToken);
        if (collection is null) return (null, null);
        if (collection.OwnerUserId == userId) return (collection, "owner");

        var member = await database.ReadingCollectionMembers
            .AsNoTracking()
            .SingleOrDefaultAsync(m => m.CollectionId == id && m.UserId == userId, cancellationToken);
        return member is null ? (null, null) : (collection, member.Role);
    }

    private async Task<CollectionDetailDto> BuildDetailResponseAsync(
        ReadingCollection collection,
        string currentUserId,
        string role,
        CancellationToken cancellationToken)
    {
        var members = await database.ReadingCollectionMembers
            .AsNoTracking()
            .Where(m => m.CollectionId == collection.Id)
            .ToArrayAsync(cancellationToken);

        var items = await database.ReadingCollectionItems
            .AsNoTracking()
            .Where(i => i.CollectionId == collection.Id)
            .OrderByDescending(i => i.CreatedAtUtc)
            .ToArrayAsync(cancellationToken);

        var userIds = new[] { collection.OwnerUserId }
            .Concat(members.Select(m => m.UserId))
            .Concat(items.Select(i => i.AddedByUserId))
            .Where(id => !string.IsNullOrEmpty(id))
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        var usersById = userIds.Length == 0
            ? new Dictionary<string, ApplicationUser>(StringComparer.Ordinal)
            : await database.Users.AsNoTracking()
                .Where(u => userIds.Contains(u.Id))
                .ToDictionaryAsync(u => u.Id, StringComparer.Ordinal, cancellationToken);

        var ownerName = usersById.TryGetValue(collection.OwnerUserId, out var ownerUser)
            ? CommentsController.PublicName(ownerUser)
            : "Signal User";

        var origin = GetPublicOrigin();
        var shareUrl = !string.IsNullOrWhiteSpace(collection.ShareSlug)
            ? $"{origin}/shared/collections/{collection.ShareSlug}"
            : null;
        var isOwner = collection.OwnerUserId == currentUserId;

        return new CollectionDetailDto(
            collection.Id,
            collection.Name,
            collection.Description,
            collection.Emoji,
            isOwner,
            isOwner || role == "editor",
            role,
            ownerName,
            members.Select(m => ToMemberDto(m, usersById)).ToArray(),
            items.Select(i => new CollectionItemDto(
                i.Id,
                i.ArticleUrl,
                i.ArticleTitle,
                i.ArticleSource,
                i.Summary,
                i.ImageUrl,
                i.Note,
                usersById.TryGetValue(i.AddedByUserId, out var adder) ? CommentsController.PublicName(adder) : "Curator",
                DateTime.SpecifyKind(i.CreatedAtUtc, DateTimeKind.Utc))).ToArray(),
            shareUrl,
            DateTime.SpecifyKind(collection.UpdatedAtUtc, DateTimeKind.Utc));
    }

    private static CollectionMemberDto ToMemberDto(
        ReadingCollectionMember member,
        IReadOnlyDictionary<string, ApplicationUser> usersById)
    {
        var name = usersById.TryGetValue(member.UserId, out var user)
            ? CommentsController.PublicName(user)
            : "Signal Friend";
        return new CollectionMemberDto(
            member.UserId,
            name,
            $"/api/social/users/{Uri.EscapeDataString(member.UserId)}/photo",
            member.Role);
    }

    private async Task<string[]> LoadAcceptedFriendIdsAsync(string userId, CancellationToken cancellationToken)
    {
        var rels = await database.FriendRelationships
            .AsNoTracking()
            .Where(r => r.Status == "Accepted" && (r.UserOneId == userId || r.UserTwoId == userId))
            .ToArrayAsync(cancellationToken);
        return rels
            .Select(r => r.UserOneId == userId ? r.UserTwoId : r.UserOneId)
            .Distinct(StringComparer.Ordinal)
            .ToArray();
    }

    private static string NormalizeName(string? name)
    {
        var clean = string.Join(' ', (name ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return clean.Length > 100 ? clean[..100] : clean;
    }

    private static string NormalizeDescription(string? description)
    {
        var clean = (description ?? "").Trim();
        return clean.Length > 400 ? clean[..400] : clean;
    }

    private static string NormalizeEmoji(string? emoji)
    {
        var clean = (emoji ?? "").Trim();
        if (clean.Length == 0) return "📚";
        return clean.Length > 12 ? clean[..12] : clean;
    }

    private string GetPublicOrigin() =>
        Request?.Host.HasValue == true
            ? $"{Request.Scheme}://{Request.Host}{Request.PathBase}"
            : "https://localhost";
}

public sealed record CreateCollectionRequest(string? Name, string? Description = null, string? Emoji = "📚");
public sealed record UpdateCollectionRequest(string? Name = null, string? Description = null, string? Emoji = null, bool? EnablePublicShare = null);
public sealed record AddCollectionMemberRequest(string? FriendUserId, string? Role = "editor");
public sealed record AddCollectionItemRequest(
    string? Url,
    string? Title,
    string? Source = null,
    string? Summary = null,
    string? ImageUrl = null,
    string? Note = null);

public sealed record CollaboratorFriendDto(string UserId, string Name, string ProfilePhotoUrl);
public sealed record CollectionMemberDto(string UserId, string Name, string ProfilePhotoUrl, string Role);
public sealed record CollectionItemDto(
    long Id,
    string Url,
    string Title,
    string Source,
    string Summary,
    string ImageUrl,
    string Note,
    string AddedByName,
    DateTime CreatedAt);

public sealed record CollectionSummaryDto(
    string Id,
    string Name,
    string Description,
    string Emoji,
    bool IsOwner,
    bool CanEdit,
    string Role,
    string OwnerName,
    int ItemCount,
    CollectionMemberDto[] Members,
    string? PublicShareUrl,
    DateTime UpdatedAt);

public sealed record CollectionDetailDto(
    string Id,
    string Name,
    string Description,
    string Emoji,
    bool IsOwner,
    bool CanEdit,
    string Role,
    string OwnerName,
    CollectionMemberDto[] Members,
    CollectionItemDto[] Items,
    string? PublicShareUrl,
    DateTime UpdatedAt);

public sealed record CollectionsOverviewResponse(
    CollectionSummaryDto[] Collections,
    CollaboratorFriendDto[] Friends);
