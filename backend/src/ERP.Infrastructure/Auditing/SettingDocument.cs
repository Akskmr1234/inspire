using System.Text.Json;

namespace ERP.Infrastructure.Auditing;

/// <summary>Reads a block of a firm's settings as the settings in it, one by one.</summary>
/// <remarks>
/// The firm's preferences are kept as one document, and the trail used to keep the start of
/// it before and after: every change looked the same and none said what had changed. Laid out
/// by path - <c>taxEnabled</c>, <c>templates.classic-a4.paper</c> - only the settings that
/// differ are kept, whole.
/// </remarks>
internal static class SettingDocument
{
    /// <summary>What is kept of a key or a password: that there is one, never what it is.</summary>
    internal const string Hidden = "\u2022\u2022\u2022\u2022\u2022\u2022";

    /// <summary>The name a document that is not a set of settings is kept under.</summary>
    private const string Whole = "Value";

    private static readonly string[] SecretNames = ["apikey", "password", "secret", "token"];

    /// <summary>What a list knows its items by: a print layout, or whose theme it is.</summary>
    private static readonly string[] Identities = ["id", "branchId", "roleId"];

    /// <summary>Adds the settings that differ between two versions of a block.</summary>
    /// <param name="old">The block before, or <see langword="null"/> when there was none.</param>
    /// <param name="now">The block after, or <see langword="null"/> when there is none left.</param>
    /// <param name="before">Takes each differing setting's value before.</param>
    /// <param name="after">Takes each differing setting's value after.</param>
    /// <param name="shorten">Writes a text as the trail keeps it.</param>
    internal static void Compare(
        string? old,
        string? now,
        Dictionary<string, object?> before,
        Dictionary<string, object?> after,
        Func<string, object?> shorten)
    {
        Dictionary<string, JsonElement> was = Read(old);
        Dictionary<string, JsonElement> becomes = Read(now);

        foreach (string setting in was.Keys.Union(becomes.Keys, StringComparer.Ordinal))
        {
            bool had = was.TryGetValue(setting, out JsonElement previous);
            bool has = becomes.TryGetValue(setting, out JsonElement current);

            if (had && has && JsonElement.DeepEquals(previous, current))
            {
                continue;
            }

            if (had)
            {
                before[setting] = Keep(setting, previous, shorten);
            }

            if (has)
            {
                after[setting] = Keep(setting, current, shorten);
            }
        }
    }

    private static Dictionary<string, JsonElement> Read(string? json)
    {
        Dictionary<string, JsonElement> settings = new(StringComparer.Ordinal);

        if (string.IsNullOrWhiteSpace(json))
        {
            return settings;
        }

        try
        {
            using JsonDocument document = JsonDocument.Parse(json);
            LayOut(string.Empty, document.RootElement.Clone(), settings);
        }
        catch (JsonException)
        {
            // Not a document at all: kept as the text it is.
            settings[Whole] = JsonSerializer.SerializeToElement(json);
        }

        return settings;
    }

    private static void LayOut(string path, JsonElement value, Dictionary<string, JsonElement> settings)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            foreach (JsonProperty property in value.EnumerateObject())
            {
                LayOut(Join(path, property.Name), property.Value, settings);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array
            && value.GetArrayLength() > 0
            && value.EnumerateArray().All(item => IdentityOf(item) is not null))
        {
            // A list of things with identifiers - print layouts, themes - is followed one by
            // one, so moving one in the list does not read as every one having changed.
            foreach (JsonElement item in value.EnumerateArray())
            {
                LayOut(Join(path, IdentityOf(item)!), item, settings);
            }
        }
        else
        {
            settings[path.Length == 0 ? Whole : path] = value;
        }
    }

    private static string? IdentityOf(JsonElement item) =>
        item.ValueKind == JsonValueKind.Object
            ? Identities
                .Select(name => item.TryGetProperty(name, out JsonElement identity)
                    && identity.ValueKind == JsonValueKind.String
                        ? identity.GetString()
                        : null)
                .FirstOrDefault(identity => !string.IsNullOrEmpty(identity))
            : null;

    private static string Join(string path, string name) => path.Length == 0 ? name : $"{path}.{name}";

    private static object? Keep(string setting, JsonElement value, Func<string, object?> shorten)
    {
        string name = setting[(setting.LastIndexOf('.') + 1)..];

        if (SecretNames.Any(secret => name.Contains(secret, StringComparison.OrdinalIgnoreCase)))
        {
            return value.ValueKind == JsonValueKind.String && value.GetString()!.Length == 0 ? string.Empty : Hidden;
        }

        return Keep(value, shorten);
    }

    private static object? Keep(JsonElement value, Func<string, object?> shorten) => value.ValueKind switch
    {
        JsonValueKind.String => shorten(value.GetString()!),
        JsonValueKind.Number => value.TryGetDecimal(out decimal number) ? number : value.GetDouble(),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        JsonValueKind.Array => value.EnumerateArray().Select(item => Keep(item, shorten)).ToList(),
        JsonValueKind.Object => value.EnumerateObject()
            .ToDictionary(property => property.Name, property => Keep(property.Value, shorten), StringComparer.Ordinal),
        _ => null,
    };
}
