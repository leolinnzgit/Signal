using System.ComponentModel.DataAnnotations;

namespace Signal.Server.Models;

public sealed class PodcastFeedToken
{
    [Key]
    [MaxLength(48)]
    public string Id { get; set; } = Guid.NewGuid().ToString("N");

    [MaxLength(450)]
    public string UserId { get; set; } = "";

    public ApplicationUser User { get; set; } = null!;

    [MaxLength(64)]
    public string TokenHash { get; set; } = "";

    [MaxLength(16)]
    public string TokenPrefix { get; set; } = "";

    [MaxLength(512)]
    public string ProtectedToken { get; set; } = "";

    public bool IncludeQueue { get; set; } = true;

    public bool IncludeDailyCast { get; set; } = true;

    public bool IncludeBookmarks { get; set; }

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public DateTime? LastAccessedAtUtc { get; set; }

    public DateTime? RevokedAtUtc { get; set; }
}
