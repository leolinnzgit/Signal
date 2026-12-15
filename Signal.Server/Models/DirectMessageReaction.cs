using System.ComponentModel.DataAnnotations;

namespace Signal.Server.Models;

public sealed class DirectMessageReaction
{
    [Key]
    public long Id { get; set; }

    public long MessageId { get; set; }

    public DirectMessage Message { get; set; } = null!;

    [MaxLength(450)]
    public string UserId { get; set; } = "";

    public ApplicationUser User { get; set; } = null!;

    [MaxLength(16)]
    public string Emoji { get; set; } = "";

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}
