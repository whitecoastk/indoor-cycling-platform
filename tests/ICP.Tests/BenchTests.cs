using System.Text.Json.Nodes;
using ICP.Host;

namespace ICP.Tests;

/// <summary>Prueba de rendimiento del mundo 3D: el resultado se guarda aparte y no toca el historial.</summary>
public class BenchTests
{
    [Fact]
    public async Task Bridge_GuardaElResultadoEnPruebasSinTocarElHistorial()
    {
        var store = new DataStore(Path.Combine(Path.GetTempPath(), "icp-bench-" + Guid.NewGuid().ToString("N")));
        await using var app = new AppService(store);
        var replies = new List<JsonNode>();
        app.Send += m => replies.Add(JsonNode.Parse(m)!);

        await app.HandleAsync("""{"id":1,"type":"bench.save","payload":{"gpu":"Prueba","scenes":[{"routeId":"isla","fps":59.8}]}}""");
        Assert.True(replies[^1]["ok"]!.GetValue<bool>(), replies[^1].ToJsonString());
        string path = replies[^1]["data"]!["path"]!.GetValue<string>();
        Assert.StartsWith(Path.Combine(store.Root, "pruebas"), path);
        Assert.Equal(59.8, JsonNode.Parse(File.ReadAllText(path))!["scenes"]![0]!["fps"]!.GetValue<double>());
        Assert.Empty(store.LoadHistory());

        await app.HandleAsync("""{"id":2,"type":"bench.save","payload":[1,2]}""");
        Assert.False(replies[^1]["ok"]!.GetValue<bool>());
    }
}
