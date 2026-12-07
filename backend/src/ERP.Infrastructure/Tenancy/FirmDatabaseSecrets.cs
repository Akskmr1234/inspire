using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;

namespace ERP.Infrastructure.Tenancy;

/// <summary>Encrypts the passwords of firm databases before they are stored.</summary>
/// <remarks>
/// <para>
/// AES-256-GCM under a key from configuration, <c>FirmDatabases:Key</c>: 32 random bytes,
/// base64. The key is kept out of the database it protects, so a copy of the configuration
/// database alone does not give away the firms' databases.
/// </para>
/// <para>
/// Without a key nothing can be stored, and registering a firm's database is refused
/// with a message saying so. Losing the key means re-entering every firm's password, so it
/// belongs with the deployment's other secrets.
/// </para>
/// </remarks>
public sealed class FirmDatabaseSecrets
{
    /// <summary>The configuration key holding the encryption key.</summary>
    public const string KeySetting = "FirmDatabases:Key";

    private const int NonceSize = 12;
    private const int TagSize = 16;

    private readonly byte[]? _key;

    /// <summary>Initialises a new instance of the <see cref="FirmDatabaseSecrets"/> class.</summary>
    /// <param name="configuration">The application's configuration.</param>
    /// <exception cref="InvalidOperationException">The key is set but is not 32 bytes of base64.</exception>
    public FirmDatabaseSecrets(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);

        string? configured = configuration[KeySetting];

        if (string.IsNullOrWhiteSpace(configured))
        {
            return;
        }

        byte[] key;

        try
        {
            key = Convert.FromBase64String(configured);
        }
        catch (FormatException exception)
        {
            throw new InvalidOperationException($"'{KeySetting}' is not base64.", exception);
        }

        if (key.Length != 32)
        {
            throw new InvalidOperationException($"'{KeySetting}' must be 32 bytes, base64 encoded.");
        }

        _key = key;
    }

    /// <summary>Gets whether a key is configured, so passwords can be stored.</summary>
    public bool IsConfigured => _key is not null;

    /// <summary>Encrypts a password for storage.</summary>
    /// <param name="password">The password.</param>
    /// <returns>The nonce, tag and ciphertext, base64.</returns>
    /// <exception cref="InvalidOperationException">No key is configured.</exception>
    public string Protect(string password)
    {
        ArgumentNullException.ThrowIfNull(password);
        byte[] key = RequireKey();

        byte[] plain = Encoding.UTF8.GetBytes(password);
        byte[] sealedBytes = new byte[NonceSize + TagSize + plain.Length];
        Span<byte> nonce = sealedBytes.AsSpan(0, NonceSize);
        Span<byte> tag = sealedBytes.AsSpan(NonceSize, TagSize);
        Span<byte> cipher = sealedBytes.AsSpan(NonceSize + TagSize);

        RandomNumberGenerator.Fill(nonce);

        using AesGcm aes = new(key, TagSize);
        aes.Encrypt(nonce, plain, cipher, tag);

        return Convert.ToBase64String(sealedBytes);
    }

    /// <summary>Decrypts a stored password.</summary>
    /// <param name="protectedPassword">What <see cref="Protect"/> returned.</param>
    /// <returns>The password.</returns>
    /// <exception cref="InvalidOperationException">No key is configured.</exception>
    /// <exception cref="CryptographicException">The value was not sealed with this key.</exception>
    public string Unprotect(string protectedPassword)
    {
        ArgumentNullException.ThrowIfNull(protectedPassword);
        byte[] key = RequireKey();

        byte[] sealedBytes = Convert.FromBase64String(protectedPassword);

        if (sealedBytes.Length < NonceSize + TagSize)
        {
            throw new CryptographicException("The stored password is not in the expected form.");
        }

        ReadOnlySpan<byte> nonce = sealedBytes.AsSpan(0, NonceSize);
        ReadOnlySpan<byte> tag = sealedBytes.AsSpan(NonceSize, TagSize);
        ReadOnlySpan<byte> cipher = sealedBytes.AsSpan(NonceSize + TagSize);
        byte[] plain = new byte[cipher.Length];

        using AesGcm aes = new(key, TagSize);
        aes.Decrypt(nonce, cipher, tag, plain);

        return Encoding.UTF8.GetString(plain);
    }

    private byte[] RequireKey() =>
        _key ?? throw new InvalidOperationException(
            $"Firm database passwords cannot be stored until '{KeySetting}' is configured "
            + "with 32 random bytes, base64 encoded.");
}
