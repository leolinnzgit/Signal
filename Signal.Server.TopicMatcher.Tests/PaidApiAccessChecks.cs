using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Signal.Server.Controllers;
using Signal.Server.Data;
using Signal.Server.Models;
using Signal.Server.Services;

internal static class PaidApiAccessChecks
{
    public static async Task RunAsync()
    {
        var temp = Directory.CreateTempSubdirectory("signal-paid-access-");
        try { await RunHttpChecksAsync(Path.Combine(temp.FullName, "usage.db")); }
        finally
        {
            SqliteConnection.ClearAllPools();
            temp.Delete(recursive: true);
        }
        Console.WriteLine("Paid API admin, grant, revoke, provider guard and free fallback checks passed.");
    }

    private static async Task RunHttpChecksAsync(string budgetPath)
    {
        const string adminId = "test-owner";
        const string readerId = "test-reader";
        const string readerEmail = "reader@example.test";
        var upstream = new Provider();
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Development" });
        builder.WebHost.UseKestrel().UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Configuration["PaidApiAccess:AdministratorUserId"] = adminId;
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        builder.Services.AddDbContext<SignalDbContext>(options => options.UseSqlite(connection));
        builder.Services.AddIdentity<ApplicationUser, IdentityRole>().AddEntityFrameworkStores<SignalDbContext>();
        builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
        builder.Services.ConfigureApplicationCookie(options =>
        {
            options.Events.OnRedirectToLogin = context => { context.Response.StatusCode = 401; return Task.CompletedTask; };
            options.Events.OnRedirectToAccessDenied = context => { context.Response.StatusCode = 403; return Task.CompletedTask; };
        });
        builder.Services.AddAuthorization(options => options.AddPolicy(PaidApiAccessController.BrowserAccountPolicy,
            policy => policy.AddAuthenticationSchemes(IdentityConstants.ApplicationScheme).RequireAuthenticatedUser()));
        builder.Services.AddRateLimiter(SignalRateLimiting.Configure);
        builder.Services.AddAntiforgery(options => options.HeaderName = "X-XSRF-TOKEN");
        builder.Services.AddControllersWithViews(options => options.Filters.Add(new AutoValidateAntiforgeryTokenAttribute()))
            .AddApplicationPart(typeof(PaidApiAccessController).Assembly);
        builder.Services.AddHttpContextAccessor();
        builder.Services.AddSingleton<PaidApiAccess>();
        builder.Services.AddSingleton(new PaidApiBudget(budgetPath, builder.Configuration, NullLogger<PaidApiBudget>.Instance));
        builder.Services.AddHttpClient("test-market").ConfigurePrimaryHttpMessageHandler(() => upstream)
            .WithPaidApiBudget(PaidApi.MarketData);

        await using var app = builder.Build();
        app.UseRouting();
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseRateLimiter();
        app.MapControllers();
        app.MapGet("/test/login/{id}", async (string id, UserManager<ApplicationUser> users, SignInManager<ApplicationUser> signIn) =>
        {
            var user = await users.FindByIdAsync(id);
            if (user is null) return Results.NotFound();
            await signIn.SignInAsync(user, isPersistent: false);
            return Results.Ok();
        });
        app.MapGet("/test/csrf", (HttpContext context, IAntiforgery csrf) =>
            Results.Json(new { token = csrf.GetAndStoreTokens(context).RequestToken }));
        app.MapGet("/test/{mode}/provider", async (string mode, IHttpClientFactory clients, CancellationToken token) =>
        {
            using var client = clients.CreateClient("test-market");
            var url = mode == "free" ? "https://query1.finance.yahoo.com/test" : "https://api.twelvedata.com/test";
            using var response = await client.GetAsync(url, token);
            return Results.StatusCode((int)response.StatusCode);
        });

        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<SignalDbContext>();
            await db.Database.EnsureCreatedAsync();
            var users = scope.ServiceProvider.GetRequiredService<UserManager<ApplicationUser>>();
            await CreateUser(users, adminId, "owner@example.test", confirmed: true);
            await CreateUser(users, readerId, readerEmail, confirmed: true);
            await CreateUser(users, "unverified", "unverified@example.test", confirmed: false);
        }
        await app.StartAsync();
        try
        {
            var address = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single());
            using var admin = Browser(address);
            using var reader = Browser(address);
            using var guest = Browser(address);
            Check((await guest.GetAsync("/api/paid-api-access")).StatusCode == HttpStatusCode.Unauthorized,
                "Only signed-in sessions may read access status.");
            Check((await guest.GetAsync("/test/paid/provider")).StatusCode == HttpStatusCode.Forbidden,
                "Anonymous requests must not reach a paid provider.");
            Check((await admin.GetAsync("/test/login/" + adminId)).IsSuccessStatusCode, "Admin test login failed.");
            Check((await reader.GetAsync("/test/login/" + readerId)).IsSuccessStatusCode, "Reader test login failed.");
            await CheckStatus(admin, isAdmin: true, hasPaidAccess: true);
            await CheckStatus(reader, isAdmin: false, hasPaidAccess: false);
            Check((await reader.GetAsync("/api/paid-api-access/grants")).StatusCode == HttpStatusCode.Forbidden,
                "A regular user must not list grants.");
            Check((await admin.PostAsJsonAsync("/api/paid-api-access/grants", new { email = readerEmail })).StatusCode == HttpStatusCode.BadRequest,
                "Granting access must require CSRF protection.");
            await SetCsrfAsync(admin);
            await SetCsrfAsync(reader);
            Check((await reader.PostAsJsonAsync("/api/paid-api-access/grants", new { email = readerEmail })).StatusCode == HttpStatusCode.Forbidden,
                "A regular user must not grant access.");
            Check((await admin.PostAsJsonAsync("/api/paid-api-access/grants", new { email = "unverified@example.test" })).StatusCode == HttpStatusCode.NotFound,
                "The account must be verified before receiving a grant.");
            Check((await reader.GetAsync("/test/paid/provider")).StatusCode == HttpStatusCode.Forbidden && upstream.PaidCalls == 0,
                "The outbound guard must block a free user before contacting the provider.");
            Check((await reader.GetAsync("/test/free/provider")).IsSuccessStatusCode && upstream.FreeCalls == 1,
                "A free market provider should remain available.");
            Check((await admin.GetAsync("/test/paid/provider")).IsSuccessStatusCode && upstream.PaidCalls == 1,
                "The configured administrator must be able to reach a paid provider.");

            for (var attempt = 0; attempt < 2; attempt++)
                Check((await admin.PostAsJsonAsync("/api/paid-api-access/grants", new { email = readerEmail })).IsSuccessStatusCode,
                    "Granting an account must succeed and be idempotent.");
            await CheckStatus(reader, isAdmin: false, hasPaidAccess: true);
            Check((await admin.GetFromJsonAsync<JsonElement>("/api/paid-api-access/grants")).GetArrayLength() == 1,
                "The administrator should see one active grant.");
            Check((await reader.GetAsync("/test/paid/provider")).IsSuccessStatusCode && upstream.PaidCalls == 2,
                "The existing reader session should pick up the paid grant.");
            Check((await reader.DeleteAsync("/api/paid-api-access/grants/" + readerId)).StatusCode == HttpStatusCode.Forbidden,
                "Paid access does not confer administration.");
            Check((await admin.DeleteAsync("/api/paid-api-access/grants/" + readerId)).StatusCode == HttpStatusCode.NoContent,
                "The administrator should be able to revoke the grant.");
            await CheckStatus(reader, isAdmin: false, hasPaidAccess: false);
            Check((await reader.GetAsync("/test/paid/provider")).StatusCode == HttpStatusCode.Forbidden && upstream.PaidCalls == 2,
                "A revoked session must stop reaching the provider on its next call.");

            var access = app.Services.GetRequiredService<PaidApiAccess>();
            using (access.ForBackgroundUser(readerId))
                Check(!await access.CanUseAsync(default), "A background job must respect its owner's revocation.");
            using (access.ForBackgroundUser(adminId))
                Check(await access.CanUseAsync(default), "An administrator's background job can use paid APIs.");
            Check(!await access.CanUseAsync(default), "Background access must end when the owner scope ends.");
            var speech = new AzureSpeechSynthesizer(Options.Create(new AzureSpeechOptions
            {
                Provider = "Azure", Region = "eastus", Key = "valid-shaped-fake-test-key"
            }), access: access);
            try
            {
                await speech.SynthesizeAsync("<speak>Test</speak>", default);
                throw new InvalidOperationException("The Speech SDK bypassed the access check.");
            }
            catch (HeadlineAudioUnavailableException error) when (error.Code == "access") { }
        }
        finally { await app.StopAsync(); }
    }

    private static HttpClient Browser(Uri address) => new(new HttpClientHandler
    {
        CookieContainer = new CookieContainer(), AllowAutoRedirect = false
    }) { BaseAddress = address };

    private static async Task SetCsrfAsync(HttpClient client)
    {
        var json = await client.GetFromJsonAsync<JsonElement>("/test/csrf");
        client.DefaultRequestHeaders.Add("X-XSRF-TOKEN", json.GetProperty("token").GetString());
    }

    private static async Task CheckStatus(HttpClient client, bool isAdmin, bool hasPaidAccess)
    {
        var status = await client.GetFromJsonAsync<JsonElement>("/api/paid-api-access");
        Check(status.GetProperty("isAdmin").GetBoolean() == isAdmin
            && status.GetProperty("hasPaidAccess").GetBoolean() == hasPaidAccess, "The account access status is incorrect.");
    }

    private static async Task CreateUser(UserManager<ApplicationUser> users, string id, string email, bool confirmed)
    {
        Check((await users.CreateAsync(new ApplicationUser
        {
            Id = id, UserName = email, Email = email, EmailConfirmed = confirmed
        })).Succeeded, "Could not create the test account.");
    }

    private static void Check(bool result, string message)
    {
        if (!result) throw new InvalidOperationException(message);
    }

    private sealed class Provider : HttpMessageHandler
    {
        public int FreeCalls { get; private set; }
        public int PaidCalls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            if (request.RequestUri!.Host == "query1.finance.yahoo.com") FreeCalls++;
            else PaidCalls++;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        }
    }
}
