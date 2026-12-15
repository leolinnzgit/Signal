using System.ComponentModel.DataAnnotations;

namespace Signal.Server.Models;

public sealed class ArticleHighlight
{
    [Key]
    [MaxLength(48)]
    public string Id { get; set; } = Guid.NewGuid().ToString("N");

    [MaxLength(450)]
    public string UserId { get; set; } = "";

    public ApplicationUser User { get; set; } = null!;

    [MaxLength(2048)]
    public string ArticleUrl { get; set; } = "";

    [MaxLength(500)]
    public string ArticleTitle { get; set; } = "";

    [MaxLength(256)]
    public string ArticleSource { get; set; } = "";

    [MaxLength(2000)]
    public string Quote { get; set; } = "";

    [MaxLength(2400)]
    public string Context { get; set; } = "";

    [MaxLength(2000)]
    public string Note { get; set; } = "";

    /// <summary>One of "yellow", "green", "blue", or "pink".</summary>
    [MaxLength(16)]
    public string Color { get; set; } = "yellow";

    public int? ParagraphIndex { get; set; }

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}
