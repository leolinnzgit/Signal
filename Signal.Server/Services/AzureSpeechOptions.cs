using System.Text.RegularExpressions;

namespace Signal.Server.Services;

public sealed class AzureSpeechOptions
{
    public const string SectionName = "Speech";
    public string Provider { get; set; } = "Windows";
    public bool Prewarm { get; set; } = false;
    public string Key { get; set; } = "";
    public string Region { get; set; } = "";
    public string FallbackKey { get; set; } = "";
    public string FallbackRegion { get; set; } = "";
    public long FallbackMonthlyCharacterLimit { get; set; } = 500_000;
    public string EnglishVoice { get; set; } = "en-NZ-MollyNeural";
    public string ChineseVoice { get; set; } = "zh-TW-HsiaoChenNeural";

    public bool Enabled => Provider.Equals("Azure", StringComparison.OrdinalIgnoreCase);
    public bool HasFallback => !string.IsNullOrWhiteSpace(FallbackKey);
    internal string EffectiveFallbackRegion => string.IsNullOrWhiteSpace(FallbackRegion) ? Region : FallbackRegion;

    internal void Validate()
    {
        if (!Enabled) return;
        ValidateCredential(Key, Region);
        if (HasFallback)
        {
            ValidateCredential(FallbackKey, EffectiveFallbackRegion);
            if (FallbackMonthlyCharacterLimit < 0)
                throw new HeadlineAudioUnavailableException("configuration", "Azure Speech fallback character limit cannot be negative.");
        }
    }

    private static void ValidateCredential(string key, string region)
    {
        if (key.Length is < 20 or > 256 || key.Any(character => char.IsWhiteSpace(character) || char.IsControl(character))
            || !Regex.IsMatch(region, "^[a-z][a-z0-9]{1,39}$"))
            throw new HeadlineAudioUnavailableException("configuration", "Azure narration needs a valid Speech resource key and region. Run Configure Signal Speech on the server.");
    }
}
