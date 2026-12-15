using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Models;

namespace Signal.Server.Data;

public sealed class SignalDbContext(DbContextOptions<SignalDbContext> options)
    : IdentityDbContext<ApplicationUser>(options)
{
    public DbSet<EarthquakeDevice> EarthquakeDevices => Set<EarthquakeDevice>();
    public DbSet<UserNewsPreferences> UserNewsPreferences => Set<UserNewsPreferences>();

    public DbSet<StoredNewsArticle> StoredNewsArticles => Set<StoredNewsArticle>();

    public DbSet<SharedNewsArticle> SharedNewsArticles => Set<SharedNewsArticle>();

    public DbSet<SharedAiAnalysis> SharedAiAnalyses => Set<SharedAiAnalysis>();

    public DbSet<TopicRefreshState> TopicRefreshStates => Set<TopicRefreshState>();

    public DbSet<UserPushSubscription> UserPushSubscriptions => Set<UserPushSubscription>();

    public DbSet<UserProfilePhoto> UserProfilePhotos => Set<UserProfilePhoto>();

    public DbSet<NewsComment> NewsComments => Set<NewsComment>();

    public DbSet<FriendRelationship> FriendRelationships => Set<FriendRelationship>();

    public DbSet<DirectMessage> DirectMessages => Set<DirectMessage>();

    public DbSet<UserPresence> UserPresences => Set<UserPresence>();

    public DbSet<ExecutiveTripwire> ExecutiveTripwires => Set<ExecutiveTripwire>();

    public DbSet<ProductWatchItem> ProductWatches => Set<ProductWatchItem>();

    public DbSet<ApiKey> ApiKeys => Set<ApiKey>();

    public DbSet<UserMuteRule> UserMuteRules => Set<UserMuteRule>();

    public DbSet<ArticleHighlight> ArticleHighlights => Set<ArticleHighlight>();

    public DbSet<PodcastFeedToken> PodcastFeedTokens => Set<PodcastFeedToken>();

    public DbSet<ReadingCollection> ReadingCollections => Set<ReadingCollection>();

    public DbSet<ReadingCollectionMember> ReadingCollectionMembers => Set<ReadingCollectionMember>();

    public DbSet<ReadingCollectionItem> ReadingCollectionItems => Set<ReadingCollectionItem>();

    public DbSet<DirectMessageReaction> DirectMessageReactions => Set<DirectMessageReaction>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        builder.Entity<WatchAlertPreferences>(rules => {
            rules.HasKey(r => r.UserId);
            rules.HasOne<ApplicationUser>().WithMany().HasForeignKey(r => r.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<NativeNotificationDevice>(device => {
            device.HasKey(d => d.Id);
            device.HasIndex(d => d.UserId);
            device.HasIndex(d => d.Token).IsUnique();
            device.HasOne<ApplicationUser>().WithMany().HasForeignKey(d => d.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<EarthquakeDevice>(device =>
        {
            device.HasKey(d => d.Id);
            device.HasIndex(d => d.UserId);
            device.HasOne<ApplicationUser>().WithMany().HasForeignKey(d => d.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<SharedNewsArticle>(article =>
        {
            article.ToTable("SharedNewsArticles");
            article.HasKey(item => item.Id);
            article.Property(item => item.Id).HasMaxLength(48);
            article.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            article.HasIndex(item => new { item.UserId, item.ContentHash }).IsUnique();
            article.HasIndex(item => new { item.UserId, item.ShareKey }).IsUnique();
            article.HasOne(item => item.User).WithMany()
                .HasForeignKey(item => item.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<SharedAiAnalysis>(analysis =>
        {
            analysis.ToTable("SharedAiAnalyses");
            analysis.HasKey(item => item.Id);
            analysis.Property(item => item.Id).HasMaxLength(48);
            analysis.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            analysis.Property(item => item.ContentHash).HasMaxLength(64).IsRequired();
            analysis.Property(item => item.Topic).HasMaxLength(160).IsRequired();
            analysis.Property(item => item.UserPrompt).HasMaxLength(1500).IsRequired();
            analysis.Property(item => item.Headline).HasMaxLength(400).IsRequired();
            analysis.Property(item => item.Analysis).HasMaxLength(12000).IsRequired();
            analysis.Property(item => item.KeyDriversJson).IsRequired();
            analysis.Property(item => item.PerspectivesJson).IsRequired();
            analysis.Property(item => item.WatchNextJson).IsRequired();
            analysis.Property(item => item.Sentiment).HasMaxLength(32).IsRequired();
            analysis.Property(item => item.CitationsJson).IsRequired();
            analysis.Property(item => item.MarketQuoteJson).IsRequired();
            analysis.Property(item => item.Model).HasMaxLength(128).IsRequired();
            analysis.Property(item => item.Language).HasMaxLength(24).IsRequired();
            analysis.Property(item => item.CoverageNote).HasMaxLength(300).IsRequired();
            analysis.HasIndex(item => new { item.UserId, item.ContentHash }).IsUnique();
            analysis.HasOne(item => item.User).WithMany()
                .HasForeignKey(item => item.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<UserNewsPreferences>(preferences =>
        {
            preferences.ToTable("UserNewsPreferences");
            preferences.HasKey(item => item.UserId);
            preferences.Property(item => item.UserId).HasMaxLength(450);
            preferences.Property(item => item.TopicsJson).IsRequired();
            preferences.Property(item => item.RssFeedsJson).IsRequired();
            preferences.Property(item => item.TickerOverridesJson).IsRequired();
            preferences.Property(item => item.WeatherLocationJson).IsRequired();
            preferences.Property(item => item.SecondaryTimeZoneJson).IsRequired();
            preferences.Property(item => item.TrendRegionsJson).IsRequired();
            preferences.Property(item => item.StoryTitleSize).HasMaxLength(16).IsRequired();
            preferences.Property(item => item.TopicHeaderSize).HasMaxLength(16).IsRequired();
            preferences.HasOne(item => item.User)
                .WithOne()
                .HasForeignKey<UserNewsPreferences>(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<StoredNewsArticle>(article =>
        {
            article.ToTable("StoredNewsArticles");
            article.HasKey(item => item.Id);
            article.Property(item => item.UserId).HasMaxLength(450);
            article.Property(item => item.Url).HasMaxLength(2048).IsRequired();
            article.Property(item => item.Title).HasMaxLength(500).IsRequired();
            article.Property(item => item.Source).HasMaxLength(256).IsRequired();
            article.Property(item => item.Summary).HasMaxLength(4000).IsRequired();
            article.Property(item => item.ImageUrl).HasMaxLength(2048).IsRequired();
            article.Property(item => item.TopicsJson).IsRequired();
            article.Property(item => item.ProvidersJson).IsRequired();
            article.Property(item => item.MarketQuotesJson).IsRequired();
            article.Property(item => item.LocationName).HasMaxLength(160).IsRequired();
            article.HasIndex(item => new { item.UserId, item.LocationExtractedAtUtc });
            article.HasIndex(item => new { item.UserId, item.Url }).IsUnique();
            article.HasIndex(item => new { item.UserId, item.IsBookmarked, item.LastSeenAtUtc });
            article.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<TopicRefreshState>(state =>
        {
            state.ToTable("TopicRefreshStates");
            state.HasKey(item => new { item.UserId, item.TopicKey });
            state.Property(item => item.UserId).HasMaxLength(450);
            state.Property(item => item.TopicKey).HasMaxLength(80);
            state.Property(item => item.Topic).HasMaxLength(80).IsRequired();
            state.Property(item => item.LastError).HasMaxLength(1000).IsRequired();
            state.HasIndex(item => item.NextRefreshAtUtc);
            state.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<UserPushSubscription>(subscription =>
        {
            subscription.ToTable("UserPushSubscriptions");
            subscription.HasKey(item => item.Id);
            subscription.Property(item => item.UserId).HasMaxLength(450);
            subscription.Property(item => item.Endpoint).HasMaxLength(4096).IsRequired();
            subscription.Property(item => item.P256Dh).HasMaxLength(256).IsRequired();
            subscription.Property(item => item.Auth).HasMaxLength(128).IsRequired();
            subscription.HasIndex(item => item.Endpoint).IsUnique();
            subscription.HasIndex(item => item.UserId);
            subscription.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<UserProfilePhoto>(photo =>
        {
            photo.ToTable("UserProfilePhotos");
            photo.HasKey(item => item.UserId);
            photo.Property(item => item.UserId).HasMaxLength(450);
            photo.Property(item => item.ImageBytes).IsRequired();
            photo.HasOne(item => item.User)
                .WithOne()
                .HasForeignKey<UserProfilePhoto>(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<NewsComment>(comment =>
        {
            comment.ToTable("NewsComments");
            comment.HasKey(item => item.Id);
            comment.Property(item => item.ArticleUrl).HasMaxLength(2048).IsRequired();
            comment.Property(item => item.ArticleTitle).HasMaxLength(500).IsRequired();
            comment.Property(item => item.UserId).HasMaxLength(450);
            comment.Property(item => item.Body).HasMaxLength(2000).IsRequired();
            comment.HasIndex(item => new { item.ArticleUrl, item.CreatedAtUtc });
            comment.HasIndex(item => item.UserId);
            comment.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<FriendRelationship>(relationship =>
        {
            relationship.ToTable("FriendRelationships");
            relationship.HasKey(item => item.Id);
            relationship.Property(item => item.UserOneId).HasMaxLength(450).IsRequired();
            relationship.Property(item => item.UserTwoId).HasMaxLength(450).IsRequired();
            relationship.Property(item => item.RequestedByUserId).HasMaxLength(450).IsRequired();
            relationship.Property(item => item.Status).HasMaxLength(16).IsRequired();
            relationship.HasIndex(item => new { item.UserOneId, item.UserTwoId }).IsUnique();
            relationship.HasIndex(item => new { item.Status, item.UpdatedAtUtc });
        });

        builder.Entity<DirectMessage>(message =>
        {
            message.ToTable("DirectMessages");
            message.HasKey(item => item.Id);
            message.Property(item => item.SenderUserId).HasMaxLength(450).IsRequired();
            message.Property(item => item.RecipientUserId).HasMaxLength(450).IsRequired();
            message.Property(item => item.Body).HasMaxLength(2000).IsRequired();
            message.Property(item => item.SharedArticleTitle).HasMaxLength(2000).IsRequired();
            message.Property(item => item.SharedArticleUrl).HasMaxLength(2048).IsRequired();
            message.Property(item => item.SharedArticleSource).HasMaxLength(256).IsRequired();
            message.HasIndex(item => new { item.SenderUserId, item.RecipientUserId, item.CreatedAtUtc });
            message.HasIndex(item => new { item.RecipientUserId, item.ReadAtUtc });
        });

        builder.Entity<ExecutiveTripwire>(tripwire =>
        {
            tripwire.ToTable("ExecutiveTripwires");
            tripwire.HasKey(item => item.Id);
            tripwire.Property(item => item.Id).HasMaxLength(64);
            tripwire.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            tripwire.Property(item => item.Name).HasMaxLength(160).IsRequired();
            tripwire.Property(item => item.KeywordsJson).IsRequired();
            tripwire.Property(item => item.TargetSuiteId).HasMaxLength(80).IsRequired();
            tripwire.Property(item => item.TargetEntityId).HasMaxLength(120).IsRequired();
            tripwire.Property(item => item.Severity).HasMaxLength(24).IsRequired();
            tripwire.Property(item => item.LastMatchedTitle).HasMaxLength(500).IsRequired();
            tripwire.Property(item => item.LastMatchedUrl).HasMaxLength(2048).IsRequired();
            tripwire.HasIndex(item => new { item.UserId, item.Enabled });
            tripwire.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ProductWatchItem>(watch =>
        {
            watch.ToTable("ProductWatches");
            watch.HasKey(item => item.Id);
            watch.Property(item => item.Id).HasMaxLength(64);
            watch.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            watch.Property(item => item.ProductName).HasMaxLength(200).IsRequired();
            watch.Property(item => item.ModelOrSku).HasMaxLength(120).IsRequired();
            watch.Property(item => item.Frequency).HasMaxLength(24).IsRequired();
            watch.Property(item => item.Currency).HasMaxLength(12).IsRequired();
            watch.Property(item => item.BestRetailer).HasMaxLength(160).IsRequired();
            watch.Property(item => item.BestOfferUrl).HasMaxLength(2048).IsRequired();
            watch.Property(item => item.PriceVerdict).HasMaxLength(32).IsRequired();
            watch.Property(item => item.Summary).HasMaxLength(2000).IsRequired();
            watch.Property(item => item.BuyingTip).HasMaxLength(600).IsRequired();
            watch.Property(item => item.CustomPrompt).HasMaxLength(800).IsRequired();
            watch.Property(item => item.CustomPromptAnswer).HasMaxLength(2000).IsRequired();
            watch.Property(item => item.QaHistoryJson).IsRequired();
            watch.Property(item => item.OffersJson).IsRequired();
            watch.Property(item => item.PriceHistoryJson).IsRequired();
            watch.Property(item => item.ModelUsed).HasMaxLength(128).IsRequired();
            watch.Property(item => item.LastError).HasMaxLength(500).IsRequired();
            watch.HasIndex(item => new { item.UserId, item.Enabled });
            watch.HasIndex(item => new { item.Enabled, item.NextCheckAtUtc });
            watch.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ApiKey>(apiKey =>
        {
            apiKey.ToTable("ApiKeys");
            apiKey.HasKey(item => item.Id);
            apiKey.Property(item => item.Id).HasMaxLength(64);
            apiKey.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            apiKey.Property(item => item.Name).HasMaxLength(80).IsRequired();
            apiKey.Property(item => item.KeyPrefix).HasMaxLength(16).IsRequired();
            apiKey.Property(item => item.KeyHash).HasMaxLength(64).IsRequired();
            apiKey.Property(item => item.ScopesJson).IsRequired();
            apiKey.HasIndex(item => item.KeyHash).IsUnique();
            apiKey.HasIndex(item => new { item.UserId, item.RevokedAtUtc });
            apiKey.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<UserMuteRule>(rule =>
        {
            rule.ToTable("UserMuteRules");
            rule.HasKey(item => item.Id);
            rule.Property(item => item.Id).HasMaxLength(48);
            rule.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            rule.Property(item => item.Kind).HasMaxLength(24).IsRequired();
            rule.Property(item => item.Pattern).HasMaxLength(160).IsRequired();
            rule.Property(item => item.ScopeTopic).HasMaxLength(80).IsRequired();
            rule.HasIndex(item => new { item.UserId, item.ExpiresAtUtc });
            rule.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ArticleHighlight>(highlight =>
        {
            highlight.ToTable("ArticleHighlights");
            highlight.HasKey(item => item.Id);
            highlight.Property(item => item.Id).HasMaxLength(48);
            highlight.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            highlight.Property(item => item.ArticleUrl).HasMaxLength(2048).IsRequired();
            highlight.Property(item => item.ArticleTitle).HasMaxLength(500).IsRequired();
            highlight.Property(item => item.ArticleSource).HasMaxLength(256).IsRequired();
            highlight.Property(item => item.Quote).HasMaxLength(2000).IsRequired();
            highlight.Property(item => item.Context).HasMaxLength(2400).IsRequired();
            highlight.Property(item => item.Note).HasMaxLength(2000).IsRequired();
            highlight.Property(item => item.Color).HasMaxLength(16).IsRequired();
            highlight.HasIndex(item => new { item.UserId, item.ArticleUrl });
            highlight.HasIndex(item => new { item.UserId, item.CreatedAtUtc });
            highlight.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<PodcastFeedToken>(feed =>
        {
            feed.ToTable("PodcastFeedTokens");
            feed.HasKey(item => item.Id);
            feed.Property(item => item.Id).HasMaxLength(48);
            feed.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            feed.Property(item => item.TokenHash).HasMaxLength(64).IsRequired();
            feed.Property(item => item.TokenPrefix).HasMaxLength(16).IsRequired();
            feed.Property(item => item.ProtectedToken).HasMaxLength(512).IsRequired();
            feed.HasIndex(item => item.TokenHash).IsUnique();
            feed.HasIndex(item => new { item.UserId, item.RevokedAtUtc });
            feed.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ReadingCollection>(collection =>
        {
            collection.ToTable("ReadingCollections");
            collection.HasKey(item => item.Id);
            collection.Property(item => item.Id).HasMaxLength(48);
            collection.Property(item => item.OwnerUserId).HasMaxLength(450).IsRequired();
            collection.Property(item => item.Name).HasMaxLength(100).IsRequired();
            collection.Property(item => item.Description).HasMaxLength(400).IsRequired();
            collection.Property(item => item.Emoji).HasMaxLength(16).IsRequired();
            collection.Property(item => item.ShareSlug).HasMaxLength(48);
            collection.HasIndex(item => item.OwnerUserId);
            collection.HasIndex(item => item.ShareSlug).IsUnique();
            collection.HasOne(item => item.OwnerUser)
                .WithMany()
                .HasForeignKey(item => item.OwnerUserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ReadingCollectionMember>(member =>
        {
            member.ToTable("ReadingCollectionMembers");
            member.HasKey(item => item.Id);
            member.Property(item => item.CollectionId).HasMaxLength(48).IsRequired();
            member.Property(item => item.UserId).HasMaxLength(450).IsRequired();
            member.Property(item => item.Role).HasMaxLength(16).IsRequired();
            member.Property(item => item.AddedByUserId).HasMaxLength(450).IsRequired();
            member.HasIndex(item => new { item.CollectionId, item.UserId }).IsUnique();
            member.HasIndex(item => item.UserId);
            member.HasOne(item => item.Collection)
                .WithMany()
                .HasForeignKey(item => item.CollectionId)
                .OnDelete(DeleteBehavior.Cascade);
            member.HasOne(item => item.User)
                .WithMany()
                .HasForeignKey(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ReadingCollectionItem>(item =>
        {
            item.ToTable("ReadingCollectionItems");
            item.HasKey(entry => entry.Id);
            item.Property(entry => entry.CollectionId).HasMaxLength(48).IsRequired();
            item.Property(entry => entry.AddedByUserId).HasMaxLength(450).IsRequired();
            item.Property(entry => entry.ArticleUrl).HasMaxLength(2048).IsRequired();
            item.Property(entry => entry.ArticleTitle).HasMaxLength(500).IsRequired();
            item.Property(entry => entry.ArticleSource).HasMaxLength(256).IsRequired();
            item.Property(entry => entry.Summary).HasMaxLength(2000).IsRequired();
            item.Property(entry => entry.ImageUrl).HasMaxLength(2048).IsRequired();
            item.Property(entry => entry.Note).HasMaxLength(600).IsRequired();
            item.HasIndex(entry => new { entry.CollectionId, entry.ArticleUrl }).IsUnique();
            item.HasOne(entry => entry.Collection)
                .WithMany()
                .HasForeignKey(entry => entry.CollectionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<DirectMessageReaction>(reaction =>
        {
            reaction.ToTable("DirectMessageReactions");
            reaction.HasKey(entry => entry.Id);
            reaction.Property(entry => entry.UserId).HasMaxLength(450).IsRequired();
            reaction.Property(entry => entry.Emoji).HasMaxLength(16).IsRequired();
            reaction.HasIndex(entry => new { entry.MessageId, entry.UserId, entry.Emoji }).IsUnique();
            reaction.HasOne(entry => entry.Message)
                .WithMany()
                .HasForeignKey(entry => entry.MessageId)
                .OnDelete(DeleteBehavior.Cascade);
            reaction.HasOne(entry => entry.User)
                .WithMany()
                .HasForeignKey(entry => entry.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<UserPresence>(presence =>
        {
            presence.ToTable("UserPresences");
            presence.HasKey(item => item.UserId);
            presence.Property(item => item.UserId).HasMaxLength(450);
            presence.HasIndex(item => item.LastSeenAtUtc);
            presence.HasOne(item => item.User)
                .WithOne()
                .HasForeignKey<UserPresence>(item => item.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });
    }
}
