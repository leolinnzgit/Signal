using System.ComponentModel.DataAnnotations;

namespace Signal.Server.Models;

public sealed class UserMuteRule
{
    [Key]
    [MaxLength(48)]
    public string Id { get; set; } = Guid.NewGuid().ToString("N");

    [MaxLength(450)]
    public string UserId { get; set; } = "";

    public ApplicationUser User { get; set; } = null!;

    /// <summary>One of "keyword", "publisher", or "topic".</summary>
    [MaxLength(24)]
    public string Kind { get; set; } = "keyword";

    [MaxLength(160)]
    public string Pattern { get; set; } = "";

    /// <summary>Empty string for global mute; otherwise the topic name to scope this rule to.</summary>
    [MaxLength(80)]
    public string ScopeTopic { get; set; } = "";

    public DateTime? ExpiresAtUtc { get; set; }

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}
