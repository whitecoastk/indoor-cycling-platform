using System.Text.Json.Nodes;
using ICP.Host;

namespace ICP.Tests;

public class WorldSettingsTests
{
    private static DataStore NewStore() => new(Path.Combine(Path.GetTempPath(), "icp-world-" + Guid.NewGuid().ToString("N")));

    [Theory]
    [InlineData("#a1B2c3", true)]
    [InlineData("#ffffff", true)]
    [InlineData("ffffff", false)]
    [InlineData("#fff", false)]
    [InlineData("#gg0000", false)]
    [InlineData(null, false)]
    public void Avatar_SoloAceptaColoresRrggbb(string? color, bool ok) => Assert.Equal(ok, Avatar.IsColor(color));

    [Theory]
    [InlineData("isla", true)]
    [InlineData("azar:123456", true)]
    [InlineData("../perfil", false)]
    [InlineData("", false)]
    [InlineData("a b", false)]
    public void Mapa_IdentificadorSeguro(string id, bool ok) => Assert.Equal(ok, WorldSettings.IsRouteId(id));

    [Fact]
    public void SinArchivo_DaColoresPorDefectoValidos()
    {
        var w = NewStore().LoadWorld();
        Assert.Null(w.RouteId);
        Assert.Null(w.Look.Validate());
    }

    [Fact]
    public async Task Bridge_GuardaCiclistaYMapaYLosRecuerda()
    {
        var store = NewStore();
        await using (var app = new AppService(store))
        {
            var replies = new List<JsonNode>();
            app.Send += m => replies.Add(JsonNode.Parse(m)!);

            await app.HandleAsync("""{"id":1,"type":"world.save","payload":{"avatar":{"helmet":"#111111","skin":"#8d5a3b","bike":"#ff0000","rims":"#00ff00","jersey":"#0000ff","bib":"#222222"}}}""");
            Assert.True(replies[^1]["ok"]!.GetValue<bool>(), replies[^1].ToJsonString());
            Assert.Equal("#8d5a3b", replies[^1]["data"]!["world"]!["avatar"]!["skin"]!.GetValue<string>());

            await app.HandleAsync("""{"id":2,"type":"world.save","payload":{"routeId":"desierto"}}""");
            Assert.True(replies[^1]["ok"]!.GetValue<bool>());

            await app.HandleAsync("""{"id":3,"type":"world.save","payload":{"avatar":{"helmet":"rojo","skin":"#8d5a3b","bike":"#ff0000","rims":"#00ff00","jersey":"#0000ff","bib":"#222222"}}}""");
            Assert.False(replies[^1]["ok"]!.GetValue<bool>());
            Assert.Contains("casco", replies[^1]["error"]!.GetValue<string>());

            await app.HandleAsync("""{"id":4,"type":"world.save","payload":{"routeId":"../x"}}""");
            Assert.False(replies[^1]["ok"]!.GetValue<bool>());
        }

        // Otra sesión de la app lee lo mismo, y guardar solo el mapa no borra los colores.
        var w = store.LoadWorld();
        Assert.Equal("desierto", w.RouteId);
        Assert.Equal("#111111", w.Look.Helmet);
        Assert.Equal("#222222", w.Look.Bib);
    }

    [Fact]
    public async Task Bridge_AlEmpezarConMapa_LoDevuelveEnLaActividadYLoRecuerda()
    {
        var store = NewStore();
        await using var app = new AppService(store);
        var replies = new List<JsonNode>();
        app.Send += m => replies.Add(JsonNode.Parse(m)!);

        await app.HandleAsync("""{"id":1,"type":"ride.start","payload":{"workoutId":null,"simulated":true,"routeId":"selva"}}""");
        Assert.True(replies.Last(r => r["id"] is not null)["ok"]!.GetValue<bool>());
        var state = replies.Last(r => r["id"] is not null)["data"]!;
        Assert.Equal("selva", state["ride"]!["routeId"]!.GetValue<string>());
        Assert.Equal("selva", store.LoadWorld().RouteId);

        await app.HandleAsync("""{"id":2,"type":"ride.discard"}""");
        Assert.True(replies.Last(r => r["id"] is not null)["ok"]!.GetValue<bool>());
    }
}
