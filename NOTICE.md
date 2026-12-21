# Notices

Indoor Cycling Platform
Copyright (C) 2026 The Indoor Cycling Platform contributors

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See [LICENSE](LICENSE).

This program is distributed in the hope that it will be useful, but WITHOUT ANY
WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
PARTICULAR PURPOSE. It is a training tool, not a medical device: ride within
your limits.

## Additional permission under GNU GPL version 3 section 7 (Garmin FIT SDK)

If you modify this program, or any covered work, by linking or combining it with
the Garmin FIT SDK (the `Garmin.FIT.Sdk` package, or a modified version of it),
containing parts covered by the terms of the Flexible and Interoperable Data
Transfer (FIT) Protocol License Agreement, the licensors of this program grant
you additional permission to convey the resulting work. The Garmin FIT SDK
itself stays under Garmin's license and is not covered by the GNU GPL; the GPL
applies only to the code of this project. Anyone who uses or redistributes the
FIT SDK must accept Garmin's license (https://developer.garmin.com/fit/download/).

## Third-party components

Not included in this repository; downloaded by the package managers at build time.

| Component | License |
|---|---|
| Garmin FIT SDK (`Garmin.FIT.Sdk`) | FIT Protocol License Agreement (Garmin) — see the exception above |
| Microsoft WebView2 SDK | BSD-3-Clause style (Microsoft) |
| three.js | MIT |
| Lucide icons | ISC |
| Barlow / Barlow Semi Condensed (Fontsource) | SIL Open Font License 1.1 |
| xUnit, coverlet, Microsoft.NET.Test.Sdk (tests only) | Apache-2.0 / MIT |
| TypeScript, Vite, Vitest (build only) | Apache-2.0 / MIT |

## Logo

The logo (`docs/img/logo.png`, `src/ICP.App/app.ico`, `ui/public/favicon.png`) was
generated with Canva's AI image tool from the app's own low-poly rider and is
released with the project under the same license.

## Map data (OpenStreetMap)

Buildings, parks and water for imported routes are downloaded by the user, on
request, from the public Overpass API. They are © OpenStreetMap contributors and
available under the Open Database License (ODbL); the app shows that credit while
they are on screen. No map data is included in this repository.

## Workout files (ZWO)

The app can import `.zwo` workout files that the user already has. ZWO is a plain
XML format documented by the community; the importer is this project's own code.
No third-party workouts are included in this repository or in the app.

## The ANT+ network key is not in the source code

The ANT+ network key is licensed by Garmin Canada (ANT Wireless), and its terms
prohibit redistributing source code that contains it. This repository never
contains it. The official release `.exe` is built with the key included by the
maintainer, who is an ANT+ Adopter. If you build the app yourself, obtain your own
key by registering as an ANT+ Adopter and enter it in the app (see the README).

## Trademarks

ANT+, Garmin, Strava, Intervals.icu, Zwift, Thinkrider and Magene are trademarks
of their respective owners. This project is independent and is not affiliated
with, endorsed by or sponsored by any of them.
