using System.ComponentModel.DataAnnotations;

namespace Signal.Server.Models;

public sealed class ReadingCollection
{
    [Key]
    [MaxLength(48)]
    public string Id { get; set; } = Guid.NewGuid().ToString("N");

    [MaxLength(450)]
    public string OwnerUserId { get; set; } = "";

    public ApplicationUser OwnerUser { get; set; } = null!;

    [MaxLength(100)]
    public string Name { get; set; } = "";

    [MaxLength(400)]
    public string Description { get; set; } = "";

    [MaxLength(16)]
    public string Emoji { get; set; } = "📚";

    [MaxLength(48)]
    public string? ShareSlug { get; set; }

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class ReadingCollectionMember
{
    [Key]
    public long Id { get; set; }

    [MaxLength(48)]
    public string CollectionId { get; set; } = "";

    public ReadingCollection Collection { get; set; } = null!;

    [MaxLength(450)]
    public string UserId { get; set; } = "";

    public ApplicationUser User { get; set; } = null!;

    /// <summary>"editor" or "viewer".</summary>
    [MaxLength(16)]
    public string Role { get; set; } = "editor";

    [MaxLength(450)]
    public string AddedByUserId { get; set; } = "";

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class ReadingCollectionItem
{
    [Key]
    public long Id { get; set; }

    [MaxLength(48)]
    public string CollectionId { get; set; } = "";

    public ReadingCollection Collection { get; set; } = null!;

    [MaxLength(450)]
    public string AddedByUserId { get; set; } = "";

    [MaxLength(2048)]
    public string ArticleUrl { get; set; } = "";

    [MaxLength(500)]
    public string ArticleTitle { get; set; } = "";

    [MaxLength(256)]
    public string ArticleSource { get; set; } = "";

    [MaxLength(2000)]
    public string Summary { get; set; } = "";

    [MaxLength(2048)]
    public string ImageUrl { get; set; } = "";

    [MaxLength(600)]
    public string Note { get; set; } = "";

    public int Position { get; set; }

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}
