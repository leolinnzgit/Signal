using System.IO;
using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OAuth.Claims;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Signal.Server.Controllers;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

if (args.Length == 1 && args[0] == HeadlineAudioWorker.Argument)
{
    Environment.ExitCode = await HeadlineAudioWorker.RunAsync();
    return;
}

var builder = WebApplication.CreateBuilder(args);

var dataDirectory = Path.Combine(builder.Environment.ContentRootPath, "App_Data");
Directory.CreateDirectory(dataDirectory);
var defaultConnection = $"Data Source={Path.Combine(dataDirectory, "signal.db")}";
var connectionString = builder.Configuration.GetConnectionString("SignalDb") ?? defaultConnection;
var keyDirectory = Path.Combine(dataDirectory, "DataProtectionKeys");
Directory.CreateDirectory(keyDirectory);

builder.Services.AddDbContext<SignalDbContext>(options => options.UseSqlite(connectionString));
var dataProtection = builder.Services
    .AddDataProtection()
    .SetApplicationName("Signal")
    .PersistKeysToFileSystem(new DirectoryInfo(keyDirectory));
if (OperatingSystem.IsWindows()) dataProtection.ProtectKeysWithDpapi(protectToLocalMachine: true);
builder.Services
    .AddIdentity<ApplicationUser, IdentityRole>(options =>
    {
        options.SignIn.RequireConfirmedEmail = true;
        options.User.RequireUniqueEmail = true;
        options.Password.RequiredLength = 12;
        options.Password.RequireDigit = true;
        options.Password.RequireLowercase = true;
        options.Password.RequireUppercase = true;
        options.Password.RequireNonAlphanumeric = true;
        options.Lockout.AllowedForNewUsers = true;
        options.Lockout.MaxFailedAccessAttempts = 5;
        options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
    })
    .AddEntityFrameworkStores<SignalDbContext>()
    .AddDefaultTokenProviders();

var googleClientId = builder.Configuration["Authentication:Google:ClientId"];
var googleClientSecret = builder.Configuration["Authentication:Google:ClientSecret"];
if (!string.IsNullOrWhiteSpace(googleClientId) && !string.IsNullOrWhiteSpace(googleClientSecret))
{
    builder.Services.AddAuthentication().AddGoogle(options =>
    {
        options.ClientId = googleClientId;
        options.ClientSecret = googleClientSecret;
        options.CallbackPath = "/signin-google";
        options.SaveTokens = false;
        options.ClaimActions.Add(new JsonKeyClaimAction(
            "urn:google:email_verified",
            System.Security.Claims.ClaimValueTypes.Boolean,
            "verified_email"));
        options.ClaimActions.Add(new JsonKeyClaimAction(
            "urn:google:email_verified",
            System.Security.Claims.ClaimValueTypes.Boolean,
            "email_verified"));
    });
}

builder.Services.ConfigureApplicationCookie(options =>
{
    options.Cookie.Name = builder.Environment.IsDevelopment() ? "Signal.Auth" : "__Host-Signal.Auth";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Lax;
    options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
        ? CookieSecurePolicy.SameAsRequest
        : CookieSecurePolicy.Always;
    options.ExpireTimeSpan = TimeSpan.FromDays(14);
    options.SlidingExpiration = true;
    options.Events = new CookieAuthenticationEvents
    {
        OnRedirectToLogin = context =>
        {
            if (context.Request.Path.StartsWithSegments("/api"))
            {
                context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return Task.CompletedTask;
            }
            context.Response.Redirect(context.RedirectUri);
            return Task.CompletedTask;
        },
        OnRedirectToAccessDenied = context =>
        {
            if (context.Request.Path.StartsWithSegments("/api"))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return Task.CompletedTask;
            }
            context.Response.Redirect(context.RedirectUri);
            return Task.CompletedTask;
        },
    };
});

builder.Services.Configure<DataProtectionTokenProviderOptions>(options =>
    options.TokenLifespan = TimeSpan.FromHours(2));
builder.Services.AddAntiforgery(options =>
{
    options.HeaderName = "X-XSRF-TOKEN";
    options.Cookie.Name = builder.Environment.IsDevelopment()
        ? "Signal.Antiforgery"
        : "__Host-Signal.Antiforgery";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
        ? CookieSecurePolicy.SameAsRequest
        : CookieSecurePolicy.Always;
});
builder.Services.AddControllersWithViews(options =>
    options.Filters.Add(new AutoValidateAntiforgeryTokenAttribute()));
builder.Services.AddAuthentication()
    .AddScheme<ApiKeyAuthenticationOptions, ApiKeyAuthenticationHandler>(
        ApiKeyAuthenticationDefaults.AuthenticationScheme,
        _ => { });
builder.Services.AddAuthorization(options =>
{
    ApiKeyAuthorization.Configure(options);
    options.AddPolicy(PaidApiAccessController.BrowserAccountPolicy, policy =>
        policy.AddAuthenticationSchemes(IdentityConstants.ApplicationScheme).RequireAuthenticatedUser());
});
builder.Services.AddRateLimiter(SignalRateLimiting.Configure);
builder.Services.AddRateLimiter(options => options.AddPolicy("audio", context => RateLimitPartition.GetFixedWindowLimiter(
    context.User.Identity?.Name ?? context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
    _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0, AutoReplenishment = true })));
builder.Services.AddSingleton<WatchPairingService>();
builder.Services.AddSingleton<ListeningHandoffService>();
builder.Services.AddSingleton<ListeningProgressService>();
builder.Services.AddSingleton<ListeningQueueService>();
builder.Services.AddSingleton<BriefingProgressService>();
builder.Services.AddSingleton<ListeningTimeService>();
builder.Services.AddRateLimiter(options => options.AddPolicy("listening-handoff", context => RateLimitPartition.GetFixedWindowLimiter(
    context.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
    _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0, AutoReplenishment = true })));
builder.Services.AddRateLimiter(options => options.AddPolicy("watch-poll", context => RateLimitPartition.GetFixedWindowLimiter(
    context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
    _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1), QueueLimit = 0, AutoReplenishment = true })));
builder.Services.AddMemoryCache();
builder.Services.AddHttpContextAccessor();
builder.Services.AddSingleton<PaidApiAccess>();
builder.Services.AddSingleton(services => new PaidApiBudget(
    Path.Combine(dataDirectory, "paid-api-usage.db"), builder.Configuration,
    services.GetRequiredService<ILogger<PaidApiBudget>>()));
builder.Services.Configure<AzureSpeechOptions>(builder.Configuration.GetSection(AzureSpeechOptions.SectionName));
builder.Services.AddHttpClient(nameof(AzureSpeechAudioRenderer), client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.SpeechSynthesis);
builder.Services.AddHttpClient(AzureSpeechSynthesizer.TokenClientName, client => client.Timeout = TimeSpan.FromSeconds(12))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });
builder.Services.AddSingleton<AzureSpeechSynthesizer>();
builder.Services.AddSingleton<AzureSpeechTranscriber>();
builder.Services.AddHttpClient(AzureSpeechTranscriber.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.SpeechTranscription);
builder.Services.AddSingleton<IAzureSpeechSynthesizer>(service => service.GetRequiredService<AzureSpeechSynthesizer>());
builder.Services.AddSingleton<IAzureSpeechStreamer>(service => service.GetRequiredService<AzureSpeechSynthesizer>());
builder.Services.AddSingleton(service => new AzureSpeechAudioRenderer(
    service.GetRequiredService<Microsoft.Extensions.Options.IOptions<AzureSpeechOptions>>(),
    service.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(AzureSpeechAudioRenderer)),
    service.GetRequiredService<IAzureSpeechSynthesizer>(), Path.Combine(dataDirectory, "HeadlineAudioClips")));
builder.Services.AddSingleton<HeadlineAudioService>();
builder.Services.AddSingleton<UserVoicePreferencesService>();
builder.Services.AddSingleton(service => new ArticleAudioStreamService(service.GetRequiredService<AzureSpeechAudioRenderer>(), service.GetRequiredService<IAzureSpeechStreamer>()));
builder.Services.AddSingleton(service => new SharedArticleAudioService(service.GetRequiredService<AzureSpeechAudioRenderer>(),
    service.GetRequiredService<IAzureSpeechStreamer>(), Path.Combine(dataDirectory, "SharedArticleAudio")));
builder.Services.AddHeadlineAudioCompression();
builder.Services.AddHostedService<HeadlineAudioHealthCheck>();
builder.Services.AddSingleton<ArticleAudioPreparationService>();
builder.Services.AddSingleton<IArticleAudioPrewarmer>(service => service.GetRequiredService<ArticleAudioPreparationService>());
builder.Services.AddHostedService(service => service.GetRequiredService<ArticleAudioPreparationService>());
builder.Services.AddHostedService<AudioCacheMaintenanceService>();
builder.Services.Configure<SmtpOptions>(builder.Configuration.GetSection(SmtpOptions.SectionName));
builder.Services.Configure<MarketDataOptions>(builder.Configuration.GetSection(MarketDataOptions.SectionName));
builder.Services.AddSingleton<GmailOAuthStore>();
builder.Services.AddSingleton<GmailApiEmailSender>();
builder.Services.AddScoped<IAccountEmailSender, AccountEmailSender>();
builder.Services.AddHttpClient(nameof(GmailApiEmailSender), client =>
{
    client.Timeout = TimeSpan.FromSeconds(30);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Signal-News-Monitor/2.0");
});
builder.Services.AddHttpClient<NewsService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(20);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Signal-News-Monitor/2.0");
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    AutomaticDecompression = System.Net.DecompressionMethods.All,
});
builder.Services.AddHttpClient<GoogleTrendsService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(15);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Signal-News-Monitor/2.0");
    client.DefaultRequestHeaders.Accept.ParseAdd("application/rss+xml, application/xml;q=0.9");
});
builder.Services.AddHttpClient<MarketDataService>(client =>
{
    client.BaseAddress = new Uri("https://api.twelvedata.com/");
    client.Timeout = TimeSpan.FromSeconds(15);
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Signal-News-Monitor/2.0");
    client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false })
    .WithPaidApiBudget(PaidApi.MarketData);
builder.Services.AddSingleton<IArticlePageRenderer, ArticlePageRenderer>();
builder.Services.Configure<AzureTranslatorOptions>(builder.Configuration.GetSection(AzureTranslatorOptions.SectionName));
builder.Services.AddSingleton<AzureTranslatorService>();
builder.Services.AddHttpClient(AzureTranslatorService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(30))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Translator);
builder.Services.Configure<AzureLanguageOptions>(builder.Configuration.GetSection(AzureLanguageOptions.SectionName));
builder.Services.AddSingleton<AzureLanguageSummaryService>();
builder.Services.AddSingleton<AzureLanguageEntityService>();
builder.Services.AddHttpClient(AzureLanguageEntityService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Language);
builder.Services.AddSingleton<AzureLanguageSentimentService>();
builder.Services.AddHttpClient(AzureLanguageSentimentService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Language);
builder.Services.AddSingleton<AzureLanguageKeyPhraseService>();
builder.Services.AddHttpClient(AzureLanguageKeyPhraseService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Language);
builder.Services.AddSingleton<AzureLanguagePiiService>();
builder.Services.AddHttpClient(AzureLanguagePiiService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Language);
builder.Services.Configure<AzureVisionOptions>(builder.Configuration.GetSection(AzureVisionOptions.SectionName));
builder.Services.AddSingleton<AzureVisionService>();
builder.Services.AddHttpClient(AzureVisionService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Vision);
builder.Services.AddSingleton<AzureMapsWeatherService>();
builder.Services.AddHttpClient(AzureMapsWeatherService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(15))
    .RemoveAllLoggers()
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Maps);
builder.Services.Configure<AzureMapsOptions>(builder.Configuration.GetSection(AzureMapsOptions.SectionName));
builder.Services.AddHttpClient(Signal.Server.Controllers.MapRenderingController.ClientName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(10);
    client.MaxResponseContentBufferSize = 2_097_152;
}).RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    UseCookies = false,
    AutomaticDecompression = System.Net.DecompressionMethods.All
}).WithPaidApiBudget(PaidApi.MapRendering);
builder.Services.Configure<AzureContentSafetyOptions>(builder.Configuration.GetSection(AzureContentSafetyOptions.SectionName));
builder.Services.AddSingleton<AzureContentSafetyService>();
builder.Services.AddHttpClient(AzureContentSafetyService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(15))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.ContentSafety);
builder.Services.Configure<AzureDocumentIntelligenceOptions>(builder.Configuration.GetSection(AzureDocumentIntelligenceOptions.SectionName));
builder.Services.AddSingleton<AzureDocumentIntelligenceService>();
builder.Services.AddHttpClient(AzureDocumentIntelligenceService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(30))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.DocumentIntelligence);
builder.Services.AddSingleton<WeatherLocationService>();
builder.Services.AddHttpClient(WeatherLocationService.HttpClientName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(4);
    client.MaxResponseContentBufferSize = 256_000;
}).RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    UseCookies = false
}).WithPaidApiBudget(PaidApi.Maps);
builder.Services.AddSingleton<NewsLocationService>();
builder.Services.AddHttpClient(NewsLocationService.GeocodeHttpClientName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(4);
    client.MaxResponseContentBufferSize = 256_000;
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Signal-News-Monitor/2.0");
}).RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    UseCookies = false
});
builder.Services.AddHttpClient(AzureLanguageSummaryService.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Language);
builder.Services.AddHttpClient(ArticlePageRenderer.HttpClientName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(8);
    client.DefaultRequestHeaders.UserAgent.ParseAdd(ArticleReaderService.BrowserUserAgent);
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    ConnectCallback = ArticleReaderService.ConnectPublicAsync,
    AutomaticDecompression = System.Net.DecompressionMethods.All,
    UseCookies = false,
});
builder.Services.AddHttpClient<ArticleReaderService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(20);
    client.DefaultRequestHeaders.UserAgent.ParseAdd(ArticleReaderService.BrowserUserAgent);
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    ConnectCallback = ArticleReaderService.ConnectPublicAsync,
    AutomaticDecompression = System.Net.DecompressionMethods.All,
});
builder.Services.AddScoped<TripwireEvaluatorService>();
builder.Services.AddScoped<TopicRefreshService>();
builder.Services.AddScoped<OpenCoverageService>();
builder.Services.AddScoped<SharedNewsImportService>();
builder.Services.AddScoped<ApiKeyService>();
builder.Services.Configure<MicrosoftFoundryOptions>(options =>
    MicrosoftFoundryOptions.BindConfiguration(options, builder.Configuration));
builder.Services.AddHttpClient(MicrosoftFoundryService.HttpClientName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(65);
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Foundry);
builder.Services.AddSingleton<MicrosoftFoundryService>();
builder.Services.AddHttpClient(WordLookupService.DictionaryHttpClientName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(5);
    client.MaxResponseContentBufferSize = 262_144;
    client.DefaultRequestHeaders.UserAgent.ParseAdd("Signal-News-Monitor/2.0");
}).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
{
    AllowAutoRedirect = false,
    UseCookies = false,
});
builder.Services.AddSingleton<WordLookupService>();
builder.Services.AddScoped<SignalBotService>();
builder.Services.AddScoped<ProductWatchService>();
builder.Services.AddScoped<ExecutiveBriefingDeliveryService>();
builder.Services.AddSingleton<VapidKeyStore>();
builder.Services.AddScoped<PushNotificationService>();
builder.Services.AddSingleton<INativePushSender, NativePushSender>();
builder.Services.AddScoped<NativeNotificationService>();
builder.Services.AddSingleton<NativeDeliveryReceipts>();
builder.Services.AddHttpClient("earthquakes", client => client.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddSingleton<EarthquakeFeed>();
builder.Services.AddHttpClient("disasters", client => client.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddSingleton<DisasterFeed>();
builder.Services.AddSingleton<DisasterAlertFeed>();
builder.Services.AddHostedService<EarthquakeMonitor>();
builder.Services.AddHostedService<TopicRefreshBackgroundService>();
builder.Services.AddHostedService<ExecutiveBriefingBackgroundService>();
builder.Services.AddHostedService<ProductWatchBackgroundService>();
builder.Services.Configure<CortexNewsOptions>(builder.Configuration.GetSection(CortexNewsOptions.SectionName));
builder.Services.AddSingleton<ICortexNewsEmbeddings, CortexNewsEmbeddings>();
builder.Services.AddSingleton<AudioTopicThreadService>();
builder.Services.AddSingleton<ICortexNewsSearch, CortexNewsSearch>();
builder.Services.AddSingleton<IBookmarkSearchService, BookmarkSearchService>();
builder.Services.AddHttpClient(CortexNewsSearch.QueryClient, client => client.Timeout = TimeSpan.FromSeconds(2))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Search);
builder.Services.AddHttpClient(CortexNewsIndexWorker.IndexClient, client => client.Timeout = TimeSpan.FromSeconds(15))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false }).WithPaidApiBudget(PaidApi.Search);
builder.Services.AddHostedService<CortexNewsIndexWorker>();
builder.Services.AddHostedService<BookmarkIndexWorker>();

var app = builder.Build();

app.UseForwardedHeaders(new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
});
app.Use(async (context, next) =>
{
    context.Response.OnStarting(() =>
    {
        if (context.Request.Path == "/" || context.Request.Path == "/index.html")
            context.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate";
        return Task.CompletedTask;
    });
    await next();
});

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/error");
    app.UseHsts();
    app.UseHttpsRedirection();
}

app.UseDefaultFiles();
app.UseResponseCompression();
app.UseStaticFiles();
app.UseRouting();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapControllers();
app.MapFallbackToFile("index.html");

await using (var scope = app.Services.CreateAsyncScope())
{
    var database = scope.ServiceProvider.GetRequiredService<SignalDbContext>();
    await database.Database.EnsureCreatedAsync();
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "WatchAlertPreferences" (
            "UserId" TEXT NOT NULL PRIMARY KEY REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE,
            "TopicsJson" TEXT NOT NULL DEFAULT '[]',
            "KeywordsJson" TEXT NOT NULL DEFAULT '[]'
        );
        CREATE TABLE IF NOT EXISTS "NativeNotificationDevice" (
            "Id" TEXT NOT NULL PRIMARY KEY,
            "UserId" TEXT NOT NULL,
            "Token" TEXT NOT NULL,
            "Kind" TEXT NOT NULL,
            "BrowserEndpoint" TEXT NULL,
            "ExpiresAtUtc" TEXT NOT NULL,
            FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS "IX_NativeNotificationDevice_UserId" ON "NativeNotificationDevice" ("UserId");
        CREATE UNIQUE INDEX IF NOT EXISTS "IX_NativeNotificationDevice_Token" ON "NativeNotificationDevice" ("Token");
        """);
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "EarthquakeDevices" (
            "Id" TEXT NOT NULL PRIMARY KEY,
            "UserId" TEXT NOT NULL REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE,
            "Latitude" REAL NOT NULL, "Longitude" REAL NOT NULL,
            "RadiusKm" REAL NOT NULL, "MinimumMagnitude" REAL NOT NULL,
            "LocationUpdatedAtUtc" TEXT NOT NULL, "EnabledAtUtc" TEXT NOT NULL,
            "PushEndpoint" TEXT NOT NULL DEFAULT '', "SeenJson" TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS "IX_EarthquakeDevices_UserId" ON "EarthquakeDevices" ("UserId");
        """);
    await DisasterDeviceSchema.UpgradeAsync(database);
    // EnsureCreated does not add new tables to an existing Identity database.
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "SharedNewsArticles" (
            "Id" TEXT NOT NULL CONSTRAINT "PK_SharedNewsArticles" PRIMARY KEY,
            "UserId" TEXT NOT NULL,
            "ContentHash" TEXT NOT NULL,
            "OriginalUrl" TEXT NOT NULL,
            "Title" TEXT NOT NULL,
            "Source" TEXT NOT NULL,
            "Byline" TEXT NOT NULL,
            "Language" TEXT NOT NULL,
            "ParagraphsJson" TEXT NOT NULL,
            "SummaryOnly" INTEGER NOT NULL,
            "CreatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_SharedNewsArticles_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "IX_SharedNewsArticles_UserId_ContentHash"
            ON "SharedNewsArticles" ("UserId", "ContentHash");
        """);
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "UserNewsPreferences" (
            "UserId" TEXT NOT NULL CONSTRAINT "PK_UserNewsPreferences" PRIMARY KEY,
            "TopicsJson" TEXT NOT NULL,
            "StoryLimit" INTEGER NOT NULL,
            "StoryTitleSize" TEXT NOT NULL DEFAULT 'large',
            "TopicHeaderSize" TEXT NOT NULL DEFAULT 'large',
            "ShowTopicFiltersWhenPinned" INTEGER NOT NULL DEFAULT 1,
            "ShowSourceFiltersWhenPinned" INTEGER NOT NULL DEFAULT 1,
            "RefreshMinutes" INTEGER NOT NULL,
            "EmailSummaryEnabled" INTEGER NOT NULL DEFAULT 0,
            "PushNewsTitlesEnabled" INTEGER NOT NULL DEFAULT 1,
            "ArticleRetentionDays" INTEGER NOT NULL DEFAULT 30,
            "GoogleEnabled" INTEGER NOT NULL,
            "GdeltEnabled" INTEGER NOT NULL,
            "RssFeedsJson" TEXT NOT NULL,
            "TickerOverridesJson" TEXT NOT NULL DEFAULT '{{}}',
            "WeatherLocationJson" TEXT NOT NULL DEFAULT '{{}}',
            "SecondaryTimeZoneJson" TEXT NOT NULL DEFAULT '{{}}',
            "TrendRegionsJson" TEXT NOT NULL DEFAULT '[]',
            "TrendsPerRegion" INTEGER NOT NULL DEFAULT 5,
            "BriefingPreferencesJson" TEXT NOT NULL DEFAULT '{{}}',
            "MarketPortfolioJson" TEXT NOT NULL DEFAULT '[]',
            "UpdatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_UserNewsPreferences_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "StoredNewsArticles" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_StoredNewsArticles" PRIMARY KEY AUTOINCREMENT,
            "UserId" TEXT NOT NULL,
            "Url" TEXT NOT NULL,
            "Title" TEXT NOT NULL,
            "Source" TEXT NOT NULL,
            "PublishedAtUtc" TEXT NOT NULL,
            "Summary" TEXT NOT NULL,
            "FullText" TEXT NOT NULL DEFAULT '',
            "ImageUrl" TEXT NOT NULL DEFAULT '',
            "TopicsJson" TEXT NOT NULL,
            "ProvidersJson" TEXT NOT NULL,
            "MarketQuotesJson" TEXT NOT NULL DEFAULT '[]',
            "FirstSeenAtUtc" TEXT NOT NULL,
            "LastSeenAtUtc" TEXT NOT NULL,
            "IsBookmarked" INTEGER NOT NULL DEFAULT 0,
            "BookmarkedAtUtc" TEXT NULL,
            "IsRead" INTEGER NOT NULL DEFAULT 0,
            "ReadAtUtc" TEXT NULL,
            "LocationName" TEXT NOT NULL DEFAULT '',
            "LocationLatitude" REAL NULL,
            "LocationLongitude" REAL NULL,
            "LocationExtractedAtUtc" TEXT NULL,
            CONSTRAINT "FK_StoredNewsArticles_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_StoredNewsArticles_UserId_Url\" ON \"StoredNewsArticles\" (\"UserId\", \"Url\");");
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_StoredNewsArticles_UserId_IsBookmarked_LastSeenAtUtc\" ON \"StoredNewsArticles\" (\"UserId\", \"IsBookmarked\", \"LastSeenAtUtc\");");
    await ArticleLocationSchema.UpgradeAsync(database);
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "TopicRefreshStates" (
            "UserId" TEXT NOT NULL,
            "TopicKey" TEXT NOT NULL,
            "Topic" TEXT NOT NULL,
            "LastAttemptedAtUtc" TEXT NULL,
            "LastSuccessfulAtUtc" TEXT NULL,
            "NextRefreshAtUtc" TEXT NULL,
            "LastViewedAtUtc" TEXT NULL,
            "LatestContentVersion" INTEGER NOT NULL DEFAULT 0,
            "ViewedContentVersion" INTEGER NOT NULL DEFAULT 0,
            "HasUnread" INTEGER NOT NULL DEFAULT 0,
            "LastError" TEXT NOT NULL DEFAULT '',
            CONSTRAINT "PK_TopicRefreshStates" PRIMARY KEY ("UserId", "TopicKey"),
            CONSTRAINT "FK_TopicRefreshStates_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_TopicRefreshStates_NextRefreshAtUtc\" ON \"TopicRefreshStates\" (\"NextRefreshAtUtc\");");
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "UserPushSubscriptions" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_UserPushSubscriptions" PRIMARY KEY AUTOINCREMENT,
            "UserId" TEXT NOT NULL,
            "Endpoint" TEXT NOT NULL,
            "P256Dh" TEXT NOT NULL,
            "Auth" TEXT NOT NULL,
            "CreatedAtUtc" TEXT NOT NULL,
            "UpdatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_UserPushSubscriptions_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_UserPushSubscriptions_Endpoint\" ON \"UserPushSubscriptions\" (\"Endpoint\");");
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_UserPushSubscriptions_UserId\" ON \"UserPushSubscriptions\" (\"UserId\");");
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "UserProfilePhotos" (
            "UserId" TEXT NOT NULL CONSTRAINT "PK_UserProfilePhotos" PRIMARY KEY,
            "ImageBytes" BLOB NOT NULL,
            "UpdatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_UserProfilePhotos_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "NewsComments" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_NewsComments" PRIMARY KEY AUTOINCREMENT,
            "ArticleUrl" TEXT NOT NULL,
            "ArticleTitle" TEXT NOT NULL,
            "UserId" TEXT NOT NULL,
            "Body" TEXT NOT NULL,
            "CreatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_NewsComments_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_NewsComments_ArticleUrl_CreatedAtUtc\" ON \"NewsComments\" (\"ArticleUrl\", \"CreatedAtUtc\");");
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_NewsComments_UserId\" ON \"NewsComments\" (\"UserId\");");
    await AnonymousCommentSchema.UpgradeAsync(database);
    await SharedArticleLinkSchema.UpgradeAsync(database);
    await NextFeaturesSchema.UpgradeAsync(database);
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "FriendRelationships" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_FriendRelationships" PRIMARY KEY AUTOINCREMENT,
            "UserOneId" TEXT NOT NULL,
            "UserTwoId" TEXT NOT NULL,
            "RequestedByUserId" TEXT NOT NULL,
            "Status" TEXT NOT NULL,
            "CreatedAtUtc" TEXT NOT NULL,
            "UpdatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_FriendRelationships_AspNetUsers_UserOneId"
                FOREIGN KEY ("UserOneId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE,
            CONSTRAINT "FK_FriendRelationships_AspNetUsers_UserTwoId"
                FOREIGN KEY ("UserTwoId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_FriendRelationships_UserOneId_UserTwoId\" ON \"FriendRelationships\" (\"UserOneId\", \"UserTwoId\");");
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_FriendRelationships_Status_UpdatedAtUtc\" ON \"FriendRelationships\" (\"Status\", \"UpdatedAtUtc\");");
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "DirectMessages" (
            "Id" INTEGER NOT NULL CONSTRAINT "PK_DirectMessages" PRIMARY KEY AUTOINCREMENT,
            "SenderUserId" TEXT NOT NULL,
            "RecipientUserId" TEXT NOT NULL,
            "Body" TEXT NOT NULL,
            "SharedArticleTitle" TEXT NOT NULL DEFAULT '',
            "SharedArticleUrl" TEXT NOT NULL DEFAULT '',
            "SharedArticleSource" TEXT NOT NULL DEFAULT '',
            "CreatedAtUtc" TEXT NOT NULL,
            "ReadAtUtc" TEXT NULL,
            CONSTRAINT "FK_DirectMessages_AspNetUsers_SenderUserId"
                FOREIGN KEY ("SenderUserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE,
            CONSTRAINT "FK_DirectMessages_AspNetUsers_RecipientUserId"
                FOREIGN KEY ("RecipientUserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_DirectMessages_SenderUserId_RecipientUserId_CreatedAtUtc\" ON \"DirectMessages\" (\"SenderUserId\", \"RecipientUserId\", \"CreatedAtUtc\");");
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_DirectMessages_RecipientUserId_ReadAtUtc\" ON \"DirectMessages\" (\"RecipientUserId\", \"ReadAtUtc\");");
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "UserPresences" (
            "UserId" TEXT NOT NULL CONSTRAINT "PK_UserPresences" PRIMARY KEY,
            "LastSeenAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_UserPresences_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_UserPresences_LastSeenAtUtc\" ON \"UserPresences\" (\"LastSeenAtUtc\");");
    await database.Database.ExecuteSqlRawAsync("""
        CREATE TABLE IF NOT EXISTS "ExecutiveTripwires" (
            "Id" TEXT NOT NULL CONSTRAINT "PK_ExecutiveTripwires" PRIMARY KEY,
            "UserId" TEXT NOT NULL,
            "Name" TEXT NOT NULL,
            "KeywordsJson" TEXT NOT NULL,
            "TargetSuiteId" TEXT NOT NULL,
            "TargetEntityId" TEXT NOT NULL DEFAULT '',
            "Severity" TEXT NOT NULL,
            "Enabled" INTEGER NOT NULL DEFAULT 1,
            "PushOnMatch" INTEGER NOT NULL DEFAULT 1,
            "TriggerCount" INTEGER NOT NULL DEFAULT 0,
            "LastTriggeredAtUtc" TEXT NULL,
            "LastMatchedTitle" TEXT NOT NULL DEFAULT '',
            "LastMatchedUrl" TEXT NOT NULL DEFAULT '',
            "CreatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_ExecutiveTripwires_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_ExecutiveTripwires_UserId_Enabled\" ON \"ExecutiveTripwires\" (\"UserId\", \"Enabled\");");

    await database.Database.ExecuteSqlRawAsync(
        """
        CREATE TABLE IF NOT EXISTS "SharedAiAnalyses" (
            "Id" TEXT NOT NULL CONSTRAINT "PK_SharedAiAnalyses" PRIMARY KEY,
            "UserId" TEXT NOT NULL,
            "ContentHash" TEXT NOT NULL,
            "Topic" TEXT NOT NULL,
            "UserPrompt" TEXT NOT NULL,
            "Headline" TEXT NOT NULL,
            "Analysis" TEXT NOT NULL,
            "KeyDriversJson" TEXT NOT NULL,
            "PerspectivesJson" TEXT NOT NULL,
            "WatchNextJson" TEXT NOT NULL,
            "Sentiment" TEXT NOT NULL,
            "CitationsJson" TEXT NOT NULL,
            "MarketQuoteJson" TEXT NOT NULL,
            "Model" TEXT NOT NULL,
            "Language" TEXT NOT NULL,
            "CoverageNote" TEXT NOT NULL,
            "CreatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_SharedAiAnalyses_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_SharedAiAnalyses_UserId_ContentHash\" ON \"SharedAiAnalyses\" (\"UserId\", \"ContentHash\");");

    await database.Database.ExecuteSqlRawAsync(
        """
        CREATE TABLE IF NOT EXISTS "ProductWatches" (
            "Id" TEXT NOT NULL CONSTRAINT "PK_ProductWatches" PRIMARY KEY,
            "UserId" TEXT NOT NULL,
            "ProductName" TEXT NOT NULL,
            "ModelOrSku" TEXT NOT NULL,
            "Frequency" TEXT NOT NULL DEFAULT 'daily',
            "Currency" TEXT NOT NULL DEFAULT 'NZD',
            "TargetPrice" TEXT NULL,
            "Enabled" INTEGER NOT NULL DEFAULT 1,
            "NotifyOnPriceDrop" INTEGER NOT NULL DEFAULT 1,
            "BestPrice" TEXT NULL,
            "RegularPrice" TEXT NULL,
            "LowestPriceEver" TEXT NULL,
            "PreviousBestPrice" TEXT NULL,
            "BestRetailer" TEXT NOT NULL DEFAULT '',
            "BestOfferUrl" TEXT NOT NULL DEFAULT '',
            "PriceVerdict" TEXT NOT NULL DEFAULT '',
            "Summary" TEXT NOT NULL DEFAULT '',
            "BuyingTip" TEXT NOT NULL DEFAULT '',
            "CustomPrompt" TEXT NOT NULL DEFAULT '',
            "CustomPromptAnswer" TEXT NOT NULL DEFAULT '',
            "QaHistoryJson" TEXT NOT NULL DEFAULT '[]',
            "OffersJson" TEXT NOT NULL DEFAULT '[]',
            "PriceHistoryJson" TEXT NOT NULL DEFAULT '[]',
            "ModelUsed" TEXT NOT NULL DEFAULT 'gpt-6.1-sol',
            "CheckCount" INTEGER NOT NULL DEFAULT 0,
            "LastCheckedAtUtc" TEXT NULL,
            "NextCheckAtUtc" TEXT NULL,
            "LastError" TEXT NOT NULL DEFAULT '',
            "CreatedAtUtc" TEXT NOT NULL,
            "UpdatedAtUtc" TEXT NOT NULL,
            CONSTRAINT "FK_ProductWatches_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_ProductWatches_UserId_Enabled\" ON \"ProductWatches\" (\"UserId\", \"Enabled\");");
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_ProductWatches_Enabled_NextCheckAtUtc\" ON \"ProductWatches\" (\"Enabled\", \"NextCheckAtUtc\");");

    await database.Database.ExecuteSqlRawAsync(
        """
        CREATE TABLE IF NOT EXISTS "ApiKeys" (
            "Id" TEXT NOT NULL CONSTRAINT "PK_ApiKeys" PRIMARY KEY,
            "UserId" TEXT NOT NULL,
            "Name" TEXT NOT NULL,
            "KeyPrefix" TEXT NOT NULL,
            "KeyHash" TEXT NOT NULL,
            "ScopesJson" TEXT NOT NULL DEFAULT '["news:read"]',
            "CreatedAtUtc" TEXT NOT NULL,
            "ExpiresAtUtc" TEXT NULL,
            "LastUsedAtUtc" TEXT NULL,
            "RevokedAtUtc" TEXT NULL,
            CONSTRAINT "FK_ApiKeys_AspNetUsers_UserId"
                FOREIGN KEY ("UserId") REFERENCES "AspNetUsers" ("Id") ON DELETE CASCADE
        );
        """);
    await database.Database.ExecuteSqlRawAsync(
        "CREATE UNIQUE INDEX IF NOT EXISTS \"IX_ApiKeys_KeyHash\" ON \"ApiKeys\" (\"KeyHash\");");
    await database.Database.ExecuteSqlRawAsync(
        "CREATE INDEX IF NOT EXISTS \"IX_ApiKeys_UserId_RevokedAtUtc\" ON \"ApiKeys\" (\"UserId\", \"RevokedAtUtc\");");

    await database.Database.OpenConnectionAsync();
    try
    {
        await using var tickerColumnCheck = database.Database.GetDbConnection().CreateCommand();
        tickerColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('ProductWatches') WHERE name = 'CustomPrompt';";
        if (Convert.ToInt32(await tickerColumnCheck.ExecuteScalarAsync()) == 0)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"ProductWatches\" ADD COLUMN \"CustomPrompt\" TEXT NOT NULL DEFAULT '';");
        }

        tickerColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('ProductWatches') WHERE name = 'CustomPromptAnswer';";
        if (Convert.ToInt32(await tickerColumnCheck.ExecuteScalarAsync()) == 0)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"ProductWatches\" ADD COLUMN \"CustomPromptAnswer\" TEXT NOT NULL DEFAULT '';");
        }

        tickerColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('ProductWatches') WHERE name = 'QaHistoryJson';";
        if (Convert.ToInt32(await tickerColumnCheck.ExecuteScalarAsync()) == 0)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"ProductWatches\" ADD COLUMN \"QaHistoryJson\" TEXT NOT NULL DEFAULT '[]';");
        }

        tickerColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'PushNewsTitlesEnabled';";
        if (Convert.ToInt32(await tickerColumnCheck.ExecuteScalarAsync()) == 0)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"PushNewsTitlesEnabled\" INTEGER NOT NULL DEFAULT 1;");
        }

        tickerColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'TickerOverridesJson';";
        var tickerColumnExists = Convert.ToInt32(await tickerColumnCheck.ExecuteScalarAsync()) > 0;
        if (!tickerColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"TickerOverridesJson\" TEXT NOT NULL DEFAULT '{{}}';");
        }

        await using var weatherLocationColumnCheck = database.Database.GetDbConnection().CreateCommand();
        weatherLocationColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'WeatherLocationJson';";
        var weatherLocationColumnExists = Convert.ToInt32(await weatherLocationColumnCheck.ExecuteScalarAsync()) > 0;
        if (!weatherLocationColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"WeatherLocationJson\" TEXT NOT NULL DEFAULT '{{}}';");
        }

        await using var secondaryTimeZoneColumnCheck = database.Database.GetDbConnection().CreateCommand();
        secondaryTimeZoneColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'SecondaryTimeZoneJson';";
        var secondaryTimeZoneColumnExists = Convert.ToInt32(await secondaryTimeZoneColumnCheck.ExecuteScalarAsync()) > 0;
        if (!secondaryTimeZoneColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"SecondaryTimeZoneJson\" TEXT NOT NULL DEFAULT '{{}}';");
        }

        await using var topicHeaderSizeColumnCheck = database.Database.GetDbConnection().CreateCommand();
        topicHeaderSizeColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'TopicHeaderSize';";
        var topicHeaderSizeColumnExists = Convert.ToInt32(await topicHeaderSizeColumnCheck.ExecuteScalarAsync()) > 0;
        if (!topicHeaderSizeColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"TopicHeaderSize\" TEXT NOT NULL DEFAULT 'large';");
        }

        await using var showTopicFiltersColumnCheck = database.Database.GetDbConnection().CreateCommand();
        showTopicFiltersColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'ShowTopicFiltersWhenPinned';";
        var showTopicFiltersColumnExists = Convert.ToInt32(await showTopicFiltersColumnCheck.ExecuteScalarAsync()) > 0;
        if (!showTopicFiltersColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"ShowTopicFiltersWhenPinned\" INTEGER NOT NULL DEFAULT 1;");
        }

        await using var showSourceFiltersColumnCheck = database.Database.GetDbConnection().CreateCommand();
        showSourceFiltersColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'ShowSourceFiltersWhenPinned';";
        var showSourceFiltersColumnExists = Convert.ToInt32(await showSourceFiltersColumnCheck.ExecuteScalarAsync()) > 0;
        if (!showSourceFiltersColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"ShowSourceFiltersWhenPinned\" INTEGER NOT NULL DEFAULT 1;");
        }

        await using var trendRegionsColumnCheck = database.Database.GetDbConnection().CreateCommand();
        trendRegionsColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'TrendRegionsJson';";
        var trendRegionsColumnExists = Convert.ToInt32(await trendRegionsColumnCheck.ExecuteScalarAsync()) > 0;
        if (!trendRegionsColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"TrendRegionsJson\" TEXT NOT NULL DEFAULT '[]';");
        }

        await using var trendsPerRegionColumnCheck = database.Database.GetDbConnection().CreateCommand();
        trendsPerRegionColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'TrendsPerRegion';";
        var trendsPerRegionColumnExists = Convert.ToInt32(await trendsPerRegionColumnCheck.ExecuteScalarAsync()) > 0;
        if (!trendsPerRegionColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"TrendsPerRegion\" INTEGER NOT NULL DEFAULT 5;");
        }

        await using var briefingPrefsColumnCheck = database.Database.GetDbConnection().CreateCommand();
        briefingPrefsColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'BriefingPreferencesJson';";
        var briefingPrefsColumnExists = Convert.ToInt32(await briefingPrefsColumnCheck.ExecuteScalarAsync()) > 0;
        if (!briefingPrefsColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"BriefingPreferencesJson\" TEXT NOT NULL DEFAULT '{{}}';");
        }

        await using var marketPortfolioColumnCheck = database.Database.GetDbConnection().CreateCommand();
        marketPortfolioColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'MarketPortfolioJson';";
        var marketPortfolioColumnExists = Convert.ToInt32(await marketPortfolioColumnCheck.ExecuteScalarAsync()) > 0;
        if (!marketPortfolioColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"MarketPortfolioJson\" TEXT NOT NULL DEFAULT '[]';");
        }

        await using var directMessageColumnCheck = database.Database.GetDbConnection().CreateCommand();
        directMessageColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('DirectMessages') WHERE name = 'SharedArticleTitle';";
        var sharedArticleTitleColumnExists = Convert.ToInt32(await directMessageColumnCheck.ExecuteScalarAsync()) > 0;
        if (!sharedArticleTitleColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"DirectMessages\" ADD COLUMN \"SharedArticleTitle\" TEXT NOT NULL DEFAULT '';");
        }

        directMessageColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('DirectMessages') WHERE name = 'SharedArticleUrl';";
        var sharedArticleUrlColumnExists = Convert.ToInt32(await directMessageColumnCheck.ExecuteScalarAsync()) > 0;
        if (!sharedArticleUrlColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"DirectMessages\" ADD COLUMN \"SharedArticleUrl\" TEXT NOT NULL DEFAULT '';");
        }

        directMessageColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('DirectMessages') WHERE name = 'SharedArticleSource';";
        var sharedArticleSourceColumnExists = Convert.ToInt32(await directMessageColumnCheck.ExecuteScalarAsync()) > 0;
        if (!sharedArticleSourceColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"DirectMessages\" ADD COLUMN \"SharedArticleSource\" TEXT NOT NULL DEFAULT '';");
        }

        await using var articleColumnCheck = database.Database.GetDbConnection().CreateCommand();
        articleColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('StoredNewsArticles') WHERE name = 'IsRead';";
        var isReadColumnExists = Convert.ToInt32(await articleColumnCheck.ExecuteScalarAsync()) > 0;
        if (!isReadColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"StoredNewsArticles\" ADD COLUMN \"IsRead\" INTEGER NOT NULL DEFAULT 0;");
        }

        articleColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('StoredNewsArticles') WHERE name = 'ReadAtUtc';";
        var readAtColumnExists = Convert.ToInt32(await articleColumnCheck.ExecuteScalarAsync()) > 0;
        if (!readAtColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"StoredNewsArticles\" ADD COLUMN \"ReadAtUtc\" TEXT NULL;");
        }

        articleColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('StoredNewsArticles') WHERE name = 'ImageUrl';";
        var imageUrlColumnExists = Convert.ToInt32(await articleColumnCheck.ExecuteScalarAsync()) > 0;
        if (!imageUrlColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"StoredNewsArticles\" ADD COLUMN \"ImageUrl\" TEXT NOT NULL DEFAULT '';");
        }

        articleColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('StoredNewsArticles') WHERE name = 'FullText';";
        if (Convert.ToInt32(await articleColumnCheck.ExecuteScalarAsync()) == 0)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"StoredNewsArticles\" ADD COLUMN \"FullText\" TEXT NOT NULL DEFAULT '';");
        }

        articleColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('StoredNewsArticles') WHERE name = 'MarketQuotesJson';";
        if (Convert.ToInt32(await articleColumnCheck.ExecuteScalarAsync()) == 0)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"StoredNewsArticles\" ADD COLUMN \"MarketQuotesJson\" TEXT NOT NULL DEFAULT '[]';");
        }

        await using var topicStateColumnCheck = database.Database.GetDbConnection().CreateCommand();
        topicStateColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('TopicRefreshStates') WHERE name = 'LastViewedAtUtc';";
        var lastViewedColumnExists = Convert.ToInt32(await topicStateColumnCheck.ExecuteScalarAsync()) > 0;
        if (!lastViewedColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"TopicRefreshStates\" ADD COLUMN \"LastViewedAtUtc\" TEXT NULL;");
        }

        topicStateColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('TopicRefreshStates') WHERE name = 'HasUnread';";
        var hasUnreadColumnExists = Convert.ToInt32(await topicStateColumnCheck.ExecuteScalarAsync()) > 0;
        if (!hasUnreadColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"TopicRefreshStates\" ADD COLUMN \"HasUnread\" INTEGER NOT NULL DEFAULT 1;");
        }

        topicStateColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('TopicRefreshStates') WHERE name = 'LatestContentVersion';";
        var latestContentVersionColumnExists = Convert.ToInt32(await topicStateColumnCheck.ExecuteScalarAsync()) > 0;
        if (!latestContentVersionColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"TopicRefreshStates\" ADD COLUMN \"LatestContentVersion\" INTEGER NOT NULL DEFAULT 0;");
        }

        topicStateColumnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('TopicRefreshStates') WHERE name = 'ViewedContentVersion';";
        var viewedContentVersionColumnExists = Convert.ToInt32(await topicStateColumnCheck.ExecuteScalarAsync()) > 0;
        if (!viewedContentVersionColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"TopicRefreshStates\" ADD COLUMN \"ViewedContentVersion\" INTEGER NOT NULL DEFAULT 0;");
        }

        if (!latestContentVersionColumnExists || !viewedContentVersionColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync("""
                UPDATE "TopicRefreshStates"
                SET "LatestContentVersion" = CASE WHEN "HasUnread" = 1 THEN 1 ELSE 0 END,
                    "ViewedContentVersion" = 0;
                """);
        }

        await database.Database.ExecuteSqlRawAsync("""
            UPDATE "StoredNewsArticles"
            SET "PublishedAtUtc" = "FirstSeenAtUtc"
            WHERE julianday("LastSeenAtUtc") - julianday("FirstSeenAtUtc") > 0.1
              AND abs(julianday("PublishedAtUtc") - julianday("LastSeenAtUtc")) < 0.001;
            """);
    }
    finally
    {
        await database.Database.CloseConnectionAsync();
    }

    var nonAsciiArticles = await database.StoredNewsArticles
        .Where(item => item.Url.Contains("dörrie") || item.Url.Contains("jürgen"))
        .ToListAsync();
    if (nonAsciiArticles.Count > 0)
    {
        foreach (var item in nonAsciiArticles)
        {
            var normalizedUrl = ArticleIdentity.NormalizeUrl(item.Url);
            if (normalizedUrl is not null && !string.Equals(item.Url, normalizedUrl, StringComparison.Ordinal))
            {
                var duplicateExists = await database.StoredNewsArticles.AnyAsync(
                    other => other.UserId == item.UserId && other.Id != item.Id && other.Url == normalizedUrl);
                if (!duplicateExists) item.Url = normalizedUrl;
            }
            if (!item.IsRead)
            {
                var storyKey = ArticleIdentity.GetStoryUrlKey(item.Url);
                if (storyKey.Length > 0)
                {
                    var candidates = await database.StoredNewsArticles
                        .AsNoTracking()
                        .Where(other => other.UserId == item.UserId && other.IsRead && other.Source == item.Source)
                        .ToListAsync();
                    var readMatch = candidates.FirstOrDefault(other =>
                        string.Equals(ArticleIdentity.GetStoryUrlKey(other.Url), storyKey, StringComparison.Ordinal));
                    if (readMatch is not null)
                    {
                        item.IsRead = true;
                        item.ReadAtUtc ??= readMatch.ReadAtUtc ?? DateTime.UtcNow;
                    }
                }
            }
        }
        await database.SaveChangesAsync();
    }

    var existingPreferences = await database.UserNewsPreferences.AsNoTracking().ToArrayAsync();
    var existingStateKeys = await database.TopicRefreshStates
        .AsNoTracking()
        .Select(item => new { item.UserId, item.TopicKey })
        .ToArrayAsync();
    var knownStates = existingStateKeys
        .Select(item => $"{item.UserId}\n{item.TopicKey}")
        .ToHashSet(StringComparer.Ordinal);
    var scheduleCreatedAt = DateTime.UtcNow;
    foreach (var preferences in existingPreferences)
    {
        string[] topics;
        try { topics = JsonSerializer.Deserialize<string[]>(preferences.TopicsJson) ?? []; }
        catch (JsonException) { topics = []; }
        foreach (var topic in topics)
        {
            var key = TopicRefreshService.NormalizeTopicKey(topic);
            if (!knownStates.Add($"{preferences.UserId}\n{key}")) continue;
            database.TopicRefreshStates.Add(new TopicRefreshState
            {
                UserId = preferences.UserId,
                TopicKey = key,
                Topic = topic,
                NextRefreshAtUtc = preferences.RefreshMinutes == 0 ? null : scheduleCreatedAt,
            });
        }
    }
    await database.SaveChangesAsync();

    await database.Database.OpenConnectionAsync();
    try
    {
        await using var columnCheck = database.Database.GetDbConnection().CreateCommand();
        columnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'EmailSummaryEnabled';";
        var emailSummaryColumnExists = Convert.ToInt32(await columnCheck.ExecuteScalarAsync()) > 0;
        if (!emailSummaryColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"EmailSummaryEnabled\" INTEGER NOT NULL DEFAULT 0;");
        }

        columnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'ArticleRetentionDays';";
        var retentionColumnExists = Convert.ToInt32(await columnCheck.ExecuteScalarAsync()) > 0;
        if (!retentionColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"ArticleRetentionDays\" INTEGER NOT NULL DEFAULT 30;");
        }

        columnCheck.CommandText = "SELECT COUNT(*) FROM pragma_table_info('UserNewsPreferences') WHERE name = 'StoryTitleSize';";
        var storyTitleSizeColumnExists = Convert.ToInt32(await columnCheck.ExecuteScalarAsync()) > 0;
        if (!storyTitleSizeColumnExists)
        {
            await database.Database.ExecuteSqlRawAsync(
                "ALTER TABLE \"UserNewsPreferences\" ADD COLUMN \"StoryTitleSize\" TEXT NOT NULL DEFAULT 'large';");
        }
    }
    finally
    {
        await database.Database.CloseConnectionAsync();
    }
}

await app.RunAsync();

public partial class Program;
