using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using System.Text.Json;

if (args.Length != 3) throw new ArgumentException("Expected installed plugin DLL, installed positive-control DLL and output JSON");
object Inspect(string path)
{
    var bytes = File.ReadAllBytes(path);
    using var pe = new PEReader(new MemoryStream(bytes, writable: false));
    if (!pe.HasMetadata) throw new BadImageFormatException("Installed assembly has no CLR metadata");
    var reader = pe.GetMetadataReader();
    var references = reader.TypeReferences.Select(handle =>
    {
        var type = reader.GetTypeReference(handle);
        return reader.GetString(type.Namespace) + "." + reader.GetString(type.Name);
    }).Order(StringComparer.Ordinal).ToArray();
    return new { path = Path.GetFullPath(path), sha256 = Convert.ToHexStringLower(SHA256.HashData(bytes)), typeReferencesCount = references.Length,
        httpTypeReferences = references.Where(name => name.StartsWith("System.Net.Http.", StringComparison.Ordinal)).ToArray(),
        internetClientTypeReferences = references.Where(name => name.StartsWith("System.Net.Http.", StringComparison.Ordinal)
            // AddressFamily and other address-policy enums cannot open connections.
            || name is "System.Net.Sockets.Socket" or "System.Net.Sockets.TcpClient" or "System.Net.Sockets.UdpClient" or "System.Net.Sockets.NetworkStream"
            || name.StartsWith("System.Net.WebSockets.ClientWebSocket", StringComparison.Ordinal)
            || name is "System.Net.WebClient" or "System.Net.WebRequest" or "System.Net.HttpWebRequest" or "System.Net.FtpWebRequest").ToArray() };
}
var production = JsonSerializer.SerializeToElement(Inspect(args[0]));
var positive = JsonSerializer.SerializeToElement(Inspect(args[1]));
var passed = production.GetProperty("internetClientTypeReferences").GetArrayLength() == 0 && positive.GetProperty("httpTypeReferences").GetArrayLength() > 0;
var result = new { passed, production, positiveControl = positive };
Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(args[2]))!);
File.WriteAllText(args[2], JsonSerializer.Serialize(result, new JsonSerializerOptions { WriteIndented = true }) + "\n");
Console.WriteLine(passed ? "Installed production has no Http type references; positive control contains Http references" : "Assembly reference check failed");
return passed ? 0 : 1;
