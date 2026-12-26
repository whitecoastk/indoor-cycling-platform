<p align="center"><img src="docs/img/logo.png" alt="Indoor Cycling Platform logo" width="160"></p>

# Indoor Cycling Platform

**A free, open-source indoor-cycling app for Windows, with an experimental Android version.** It controls your smart
trainer (ERG and SIM), reads your power meter and heart-rate strap, runs
structured workouts and saves standard FIT files. There's no subscription and no
account, and everything stays on your device.

> The name is provisional. The interface comes in seven languages; corrections are welcome.

License: [GPL-3.0-or-later](LICENSE), with exceptions for the Garmin FIT SDK and the ANT+ Android library (see [NOTICE](NOTICE.md)).

## Features

- **Real trainer control** over **ANT+ FE-C**, the main transport (USB stick), with
  Bluetooth LE as a fallback. Two modes:
  - ERG: holds a power target.
  - SIM: simulates slope, wind and rolling resistance.
- **Sensors**: power meter (power and cadence) and heart-rate strap, over ANT+ or
  BLE, with automatic reconnection.
- **Structured workouts**: a built-in library, a visual editor (blocks by zone, in
  % FTP or watts, with ramps and repeats) and import of `.zwo` workout files.
- **Training metrics**: NP, IF, TSS, heart-rate zones, kcal and laps.
- **Nothing gets lost**: the ride is backed up every minute. If the PC or the app dies, the ride
  is in your history the next time you open it.
- **FIT export**, validated after every ride, ready for Garmin Connect, Strava,
  Intervals.icu or TrainingPeaks.
- **Simulated rig**: try everything without hardware. Simulated rides are
  clearly marked and never mixed with real ones.
- **Three HUD layouts**: monitor close by, TV far away, or laptop on the bike.
- **Seven languages**: Spanish (Mexico), English, French, German, Portuguese (Brazil),
  Simplified Chinese and Hindi. The app starts in your Windows language and you can
  change it in Profile.

### 3D world (this branch, `mundo-3d`)

This branch adds these on top of the same training core (on the desktop it's
the **Indoor Cycling Platform 3D** shortcut):

- **A 3D world** (three.js) with seven maps (island, coast, suburbs, two forests,
  desert, jungle) plus random routes. In free rides, climbs are sent to the trainer.
- **Two looks for every map**: *Realistic mode* (grass, leafy trees, detailed houses, soft
  shadows and mist) and *Performance mode* (blocky, for modest PCs). The app asks the first
  time it opens, and you can change it in **Profile → Graphics**. Every map is capped at 60 fps.
- **Your own rider**: pick the colours of the helmet, skin, jersey, bib shorts,
  bike and rims.
- **Bots with real drafting**: riding on a wheel lowers your CdA, and in SIM mode
  the trainer eases off. There's also a pacer at a fixed W/kg.
- **Real routes from GPX or FIT files** (Strava, Komoot, Garmin, RideWithGPS…):
  the real road shape, distance and climbs, as a loop or out-and-back. You pick the
  scenery, because a GPX file doesn't say what the place looks like.
- **Real city from OpenStreetMap** for imported routes: one click downloads the
  buildings within 150 m of the road (with their real footprint and height, when OSM has
  it) and the parks, woods, sports fields, lakes and open rivers within 250 m. The route
  line is sent to the public Overpass API; nothing else is. Map data
  © OpenStreetMap contributors, ODbL.
- **Performance test**: an automatic rider (bot) rides a few maps while the app measures
  frames per second on your PC. It doesn't touch the trainer and saves no activity. Open it
  from Home, or start the app with `--prueba` to run it right away.
- **Automatic uploads** to Intervals.icu, and to Strava through your own Strava
  API app. Strava has required a paid subscription for API access since June 2026,
  so there's also a one-click manual Strava helper.

The 3D world only draws. Speed and distance always come from the core's physics,
and training never depends on the graphics (press **M** to hide them).

## Hardware

| Tested | Connection |
|---|---|
| Thinkrider X2 Max smart trainer | ANT+ FE-C (also FE-C over BLE) |
| Magene PES P515 power meter | ANT+ power |
| Generic heart-rate strap | ANT+ / BLE |
| Garmin ANT USB Stick 2 (`0FCF:1008`) | USB, stock driver (no Zadig needed) |

Any trainer that speaks ANT+ FE-C should work. Trainers that only support BLE
FTMS aren't supported yet. See [docs/04-verificacion-hardware.md](docs/04-verificacion-hardware.md).

## The ANT+ network key

The ANT+ network key is licensed by ANT Wireless (Garmin). Its terms don't allow
publishing it in source code, so **this repository never contains it**.

- **Release downloads** (the `.exe` on the Releases page) already include the key,
  so ANT+ works out of the box.
- **If you build from source**, you need your own key. To get it:

1. Create a free account at [thisisant.com](https://www.thisisant.com) and
   register as an **ANT+ Adopter**, which means accepting the ANT+ Adopter agreement.
2. Copy the ANT+ network key from the developer area. It's 8 bytes, written as 16 hex digits.
3. In the app, go to **Dispositivos** and paste it into the *Clave de red ANT+*
   field. It's saved only in your data folder.

Developers can put it in `config/ant-network-key.txt` instead. Git ignores that
file. The format is `0123456789ABCDEF` (that example is a dummy). If that file
exists, `tools\publicar-app.cmd` builds the key into the `.exe`; whoever
distributes that `.exe` must be an ANT+ Adopter. A key saved in the app always
takes priority over the built-in one. Without a key, the app still works with
Bluetooth sensors and the simulated rig.

## Download

Download the latest `.zip` from the
[Releases page](https://github.com/whitecoastk/indoor-cycling-platform/releases),
unzip it anywhere and run `IndoorCyclingPlatform.exe`. You can also build it
yourself (see below). You need Windows 10 (version 2004) or Windows 11, x64, with the
[WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/),
which Windows 11 already includes.

## Build from source

Requirements: the [.NET 10 SDK](https://dotnet.microsoft.com/download) and
[Node.js 22 or newer](https://nodejs.org).

```powershell
git clone <this repository>
cd IndoorCyclingPlatform

# 1. User interface (TypeScript + Vite)
cd ui; npm ci; npm run build; cd ..

# 2. Tests
dotnet test tests\ICP.Tests

# 3. Run the desktop app
dotnet run --project src\ICP.App
```

Other ways to run it:

```powershell
# The same interface in a browser, at http://localhost:5199
dotnet run --project src\ICP.Console -- ui

# A simulated ride written to a FIT file, with no hardware
dotnet run --project src\ICP.Console -- simulate --out data\sim.fit

# A self-contained build, saved as publicado\ICP\IndoorCyclingPlatform.exe
tools\publicar-app.cmd
```

When you run from the repository, your profile, workouts and rides are stored in
`data\`. An installed copy stores them in `%LOCALAPPDATA%\IndoorCyclingPlatform`.

### Android (experimental)

`tools\publicar-android.cmd` builds `publicado\android\IndoorCyclingPlatform.apk` for phones and
tablets with Android 8 or newer. The Android tools it needs are listed in
[docs/05-modulos.md](docs/05-modulos.md) (in Spanish). It connects over
Bluetooth and, on phones with an ANT+ chip, over ANT+ (it needs two free Garmin apps from Google
Play; the app tells you which). The USB stick only works with the Windows app.

## Project layout

| Folder | What it does |
|---|---|
| `src/ICP.Protocols` | Encodes and decodes ANT+, FE-C and FTMS messages |
| `src/ICP.Core` | Physics, ERG/SIM control, workouts, metrics, ride sessions |
| `src/ICP.Devices.Ant` | ANT USB stick transport (main) |
| `src/ICP.Devices.Ble` | Bluetooth LE transport (fallback) |
| `src/ICP.Devices.Simulated` | Simulated trainer and sensors |
| `src/ICP.Fit` | Writes and validates FIT files |
| `src/ICP.Host` | App service, data store, JSON bridge to the interface |
| `src/ICP.App` | WPF + WebView2 desktop shell |
| `src/ICP.Mobile` | Android shell (.NET MAUI); same interface and core |
| `src/ICP.Console` | Command-line tools and the browser dev server |
| `ui/` | Interface (TypeScript, no framework; three.js on `mundo-3d`) |
| `tests/ICP.Tests` | xUnit tests |
| `tools/probes` | Python hardware probes (BLE scan, ANT, FIT summary) |

### Documents (in Spanish)

1. [Research](docs/01-investigacion.md): hardware and protocols.
2. [Architecture](docs/02-arquitectura.md): technology comparison, modules and contracts.
3. [Risks and roadmap](docs/03-riesgos-y-roadmap.md).
4. [Hardware checks](docs/04-verificacion-hardware.md).
5. [Modules](docs/05-modulos.md).
6. [Tasks](docs/TAREAS.md).

### Hardware probes

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install bleak fitdecode
.\.venv\Scripts\python.exe tools\probes\ble_scan.py
.\.venv\Scripts\python.exe tools\probes\fit_summary.py <file.fit>
```

## Contributing

Issues and pull requests are welcome. Support for more trainers, translations,
and bug reports with a FIT file attached are especially useful.

- Before a pull request, run `dotnet test tests\ICP.Tests`, and `npx tsc --noEmit` and `npm test` in `ui/`.
- **Translations**: interface text is written in Spanish inside `t('…')` and that
  text is the key. Each language is a JSON file in `ui/src/i18n/` (`"Spanish text": "translation"`).
  `npm test` fails if a key is missing, left over, or loses a `{0}` placeholder or
  an HTML tag. To add a language, add its JSON file and a line to `LANGS` in `ui/src/i18n.ts`.
- **Never commit keys.** No ANT+ network key, API keys or tokens in code, tests,
  docs or commits. Use the dummy `0123456789ABCDEF` in examples.
- Don't fake device data. If something needs extra hardware, document that.
- By contributing, you agree that your contribution is licensed under
  GPL-3.0-or-later, with the same exceptions.

## Support the project

The app is free and will stay free. If it saves you a subscription, a donation
helps pay for code signing and test hardware.

[![Donate with PayPal](https://img.shields.io/badge/Donate-PayPal-0070ba?logo=paypal&logoColor=white)](https://www.paypal.me/kriss839)

Donations are voluntary and don't unlock anything: every feature is the same for everyone.

## License

Copyright (C) 2026 The Indoor Cycling Platform contributors.

Released under the [GNU General Public License v3.0 or later](LICENSE), with an
additional permission to link with the Garmin FIT SDK and the ANT+ Android library, which keep their own
license. Third-party components and trademarks are listed in [NOTICE.md](NOTICE.md).

ANT+, Garmin, Strava, Intervals.icu, Zwift, Thinkrider and Magene are trademarks
of their respective owners. This project isn't affiliated with any of them.
