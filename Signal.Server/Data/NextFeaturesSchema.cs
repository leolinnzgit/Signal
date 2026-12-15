using Microsoft.EntityFrameworkCore;

namespace Signal.Server.Data;

internal static class NextFeaturesSchema
{
    internal static async Task UpgradeAsync(SignalDbContext database, CancellationToken cancellationToken = default)
    {
        await database.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS "UserMuteRules" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_UserMuteRules" PRIMARY KEY,
                "UserId" TEXT NOT NULL,
                "Kind" TEXT NOT NULL DEFAULT 'keyword',
                "Pattern" TEXT NOT NULL,
                "ScopeTopic" TEXT NOT NULL DEFAULT '',
                "ExpiresAtUtc" TEXT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                CONSTRAINT "FK_UserMuteRules_AspNetUsers_UserId"
                    FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_UserMuteRules_UserId_ExpiresAtUtc"
                ON "UserMuteRules" ("UserId", "ExpiresAtUtc");

            CREATE TABLE IF NOT EXISTS "ArticleHighlights" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_ArticleHighlights" PRIMARY KEY,
                "UserId" TEXT NOT NULL,
                "ArticleUrl" TEXT NOT NULL,
                "ArticleTitle" TEXT NOT NULL DEFAULT '',
                "ArticleSource" TEXT NOT NULL DEFAULT '',
                "Quote" TEXT NOT NULL,
                "Context" TEXT NOT NULL DEFAULT '',
                "Note" TEXT NOT NULL DEFAULT '',
                "Color" TEXT NOT NULL DEFAULT 'yellow',
                "ParagraphIndex" INTEGER NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                CONSTRAINT "FK_ArticleHighlights_AspNetUsers_UserId"
                    FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_ArticleHighlights_UserId_ArticleUrl"
                ON "ArticleHighlights" ("UserId", "ArticleUrl");
            CREATE INDEX IF NOT EXISTS "IX_ArticleHighlights_UserId_CreatedAtUtc"
                ON "ArticleHighlights" ("UserId", "CreatedAtUtc");

            CREATE TABLE IF NOT EXISTS "PodcastFeedTokens" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_PodcastFeedTokens" PRIMARY KEY,
                "UserId" TEXT NOT NULL,
                "TokenHash" TEXT NOT NULL,
                "TokenPrefix" TEXT NOT NULL DEFAULT '',
                "ProtectedToken" TEXT NOT NULL DEFAULT '',
                "IncludeQueue" INTEGER NOT NULL DEFAULT 1,
                "IncludeDailyCast" INTEGER NOT NULL DEFAULT 1,
                "IncludeBookmarks" INTEGER NOT NULL DEFAULT 0,
                "CreatedAtUtc" TEXT NOT NULL,
                "LastAccessedAtUtc" TEXT NULL,
                "RevokedAtUtc" TEXT NULL,
                CONSTRAINT "FK_PodcastFeedTokens_AspNetUsers_UserId"
                    FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_PodcastFeedTokens_TokenHash"
                ON "PodcastFeedTokens" ("TokenHash");
            CREATE INDEX IF NOT EXISTS "IX_PodcastFeedTokens_UserId_RevokedAtUtc"
                ON "PodcastFeedTokens" ("UserId", "RevokedAtUtc");

            CREATE TABLE IF NOT EXISTS "ReadingCollections" (
                "Id" TEXT NOT NULL CONSTRAINT "PK_ReadingCollections" PRIMARY KEY,
                "OwnerUserId" TEXT NOT NULL,
                "Name" TEXT NOT NULL,
                "Description" TEXT NOT NULL DEFAULT '',
                "Emoji" TEXT NOT NULL DEFAULT '📚',
                "ShareSlug" TEXT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                "UpdatedAtUtc" TEXT NOT NULL,
                CONSTRAINT "FK_ReadingCollections_AspNetUsers_OwnerUserId"
                    FOREIGN KEY ("OwnerUserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "IX_ReadingCollections_OwnerUserId"
                ON "ReadingCollections" ("OwnerUserId");
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_ReadingCollections_ShareSlug"
                ON "ReadingCollections" ("ShareSlug");

            CREATE TABLE IF NOT EXISTS "ReadingCollectionMembers" (
                "Id" INTEGER NOT NULL CONSTRAINT "PK_ReadingCollectionMembers" PRIMARY KEY AUTOINCREMENT,
                "CollectionId" TEXT NOT NULL,
                "UserId" TEXT NOT NULL,
                "Role" TEXT NOT NULL DEFAULT 'editor',
                "AddedByUserId" TEXT NOT NULL DEFAULT '',
                "CreatedAtUtc" TEXT NOT NULL,
                CONSTRAINT "FK_ReadingCollectionMembers_ReadingCollections_CollectionId"
                    FOREIGN KEY ("CollectionId") REFERENCES "ReadingCollections" ("Id") ON DELETE CASCADE,
                CONSTRAINT "FK_ReadingCollectionMembers_AspNetUsers_UserId"
                    FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_ReadingCollectionMembers_CollectionId_UserId"
                ON "ReadingCollectionMembers" ("CollectionId", "UserId");
            CREATE INDEX IF NOT EXISTS "IX_ReadingCollectionMembers_UserId"
                ON "ReadingCollectionMembers" ("UserId");

            CREATE TABLE IF NOT EXISTS "ReadingCollectionItems" (
                "Id" INTEGER NOT NULL CONSTRAINT "PK_ReadingCollectionItems" PRIMARY KEY AUTOINCREMENT,
                "CollectionId" TEXT NOT NULL,
                "AddedByUserId" TEXT NOT NULL DEFAULT '',
                "ArticleUrl" TEXT NOT NULL,
                "ArticleTitle" TEXT NOT NULL DEFAULT '',
                "ArticleSource" TEXT NOT NULL DEFAULT '',
                "Summary" TEXT NOT NULL DEFAULT '',
                "ImageUrl" TEXT NOT NULL DEFAULT '',
                "Note" TEXT NOT NULL DEFAULT '',
                "Position" INTEGER NOT NULL DEFAULT 0,
                "CreatedAtUtc" TEXT NOT NULL,
                CONSTRAINT "FK_ReadingCollectionItems_ReadingCollections_CollectionId"
                    FOREIGN KEY ("CollectionId") REFERENCES "ReadingCollections" ("Id") ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_ReadingCollectionItems_CollectionId_ArticleUrl"
                ON "ReadingCollectionItems" ("CollectionId", "ArticleUrl");

            CREATE TABLE IF NOT EXISTS "DirectMessageReactions" (
                "Id" INTEGER NOT NULL CONSTRAINT "PK_DirectMessageReactions" PRIMARY KEY AUTOINCREMENT,
                "MessageId" INTEGER NOT NULL,
                "UserId" TEXT NOT NULL,
                "Emoji" TEXT NOT NULL,
                "CreatedAtUtc" TEXT NOT NULL,
                CONSTRAINT "FK_DirectMessageReactions_DirectMessages_MessageId"
                    FOREIGN KEY ("MessageId") REFERENCES "DirectMessages" ("Id") ON DELETE CASCADE,
                CONSTRAINT "FK_DirectMessageReactions_AspNetUsers_UserId"
                    FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "IX_DirectMessageReactions_MessageId_UserId_Emoji"
                ON "DirectMessageReactions" ("MessageId", "UserId", "Emoji");
            """, cancellationToken);
    }
}
