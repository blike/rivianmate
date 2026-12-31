<h1>
  <img src="web/public/icon.svg" alt="RivianMate" width="40" height="40" align="absmiddle">
  RivianMate
</h1>

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)
[![Build status](https://img.shields.io/github/actions/workflow/status/blike/rivianmate/docker-publish.yml?branch=main&label=build)](https://github.com/blike/rivianmate/actions/workflows/docker-publish.yml)
[![Latest version](https://img.shields.io/github/v/release/blike/rivianmate?sort=semver&label=version&color=brightgreen)](https://github.com/blike/rivianmate/releases/latest)
[![Docker image size](https://img.shields.io/docker/image-size/mitchvitale/rivianmate/latest?label=image%20size)](https://hub.docker.com/r/mitchvitale/rivianmate/tags)
[![Docker pulls](https://img.shields.io/docker/pulls/mitchvitale/rivianmate)](https://hub.docker.com/r/mitchvitale/rivianmate)

**A self-hosted data logger and dashboard for your Rivian.**

Drives, charging, battery health, and live vehicle state, recorded in your own database and shown on
a dashboard you can open from anywhere.

**[Documentation](https://rivianmate.org/docs/intro)** ·
[Install](https://rivianmate.org/docs/installation/docker) · [FAQ](https://rivianmate.org/docs/faq)
· [Discord](https://rivianmate.org/discord) · [Changelog](CHANGELOG.md)

<p>
  <img src="docs/screenshots/dashboard-desktop.png" alt="The dashboard on a desktop, partway through a drive home" width="73%">
  <img src="docs/screenshots/dashboard-mobile.png" alt="The dashboard on a phone, on the same drive home" width="23%">
</p>

## Why RivianMate

- **Self-hosted and private.** Run RivianMate on your own infrastructure using Docker Compose. Your
  vehicle data stays on your server, with no third-party cloud services or telemetry.
- **Read-only integration.** RivianMate monitors vehicle data without sending commands to your
  Rivian. API usage is designed to minimize unnecessary requests and avoid interfering with the
  official Rivian app.
- **R1 and R2 support.** Compatible with Rivian R1T, R1S, and R2 vehicles.

## Features

- **Live dashboard:** battery, range, charging, doors and windows, tire pressures, climate and
  software.
- **Drives:** routes, efficiency, energy use, addresses and the weather on each one.
- **Trips:** group drives and charges into a journey, with a map, replay, timeline and totals.
- **Charging:** power curves, energy added and costs, with your own electricity rates.
- **Battery and vehicle health:** capacity over time, parked drain, tire pressure trends and
  software history.
- **Notifications:** alerts through
  [Discord or Apprise](https://rivianmate.org/docs/configuration/notifications).
- **Imports:** bring your history from
  [Rivian Roamer or ElectraFi](https://rivianmate.org/docs/import/overview).
- **Integrations:** a [read-only API](https://rivianmate.org/docs/integrations/api),
  [Grafana dashboards](https://rivianmate.org/docs/integrations/grafana) and
  [Tesla vehicles](https://rivianmate.org/docs/integrations/teslamate) alongside your Rivian.

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Docker Compose, a machine that stays on,
and a Rivian account with an R1T, R1S or R2.

```bash
mkdir rivianmate && cd rivianmate
curl -LO https://raw.githubusercontent.com/blike/rivianmate/main/docker-compose.yml
curl -Lo .env https://raw.githubusercontent.com/blike/rivianmate/main/.env.example
```

Edit `.env` to set `APP_SECRET` (generate one with `openssl rand -hex 32`) and `POSTGRES_PASSWORD`,
then start it:

```bash
docker compose up -d
```

Open `http://localhost:4000` and follow the setup wizard.

> **Important:** Keep `APP_SECRET` safe and unchanged: it encrypts your Rivian tokens. Don't expose
> port 4000 to the internet; use
> [HTTPS or a private network](https://rivianmate.org/docs/installation/reverse-proxy) for remote
> access.

The [installation guide](https://rivianmate.org/docs/installation/docker) covers each step in
detail.

## Documentation

Full guides are on the [documentation site](https://rivianmate.org/docs/intro).

| Topic         | Guides                                                                                                                                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Running it    | [Install](https://rivianmate.org/docs/installation/docker) · [Remote access](https://rivianmate.org/docs/installation/reverse-proxy) · [Update](https://rivianmate.org/docs/installation/updating) · [Back up and restore](https://rivianmate.org/docs/installation/backup-restore) |
| Configuration | [Environment variables](https://rivianmate.org/docs/configuration/environment-variables) · [Settings](https://rivianmate.org/docs/configuration/settings) · [Notifications](https://rivianmate.org/docs/configuration/notifications)                                                |
| Your data     | [Importing](https://rivianmate.org/docs/import/overview) · [Privacy and security](https://rivianmate.org/docs/privacy-security)                                                                                                                                                     |
| Integrations  | [API](https://rivianmate.org/docs/integrations/api) · [Grafana](https://rivianmate.org/docs/integrations/grafana) · [TeslaMate](https://rivianmate.org/docs/integrations/teslamate) · [Community projects](https://rivianmate.org/docs/community/projects)                          |
| Contributing  | [Development setup](https://rivianmate.org/docs/contributing/development) · [Guidelines](https://rivianmate.org/docs/contributing/guidelines)                                                                                                                                       |

## Privacy and security

Your history stays in your own PostgreSQL database, Rivian tokens are encrypted, and there is no
telemetry. RivianMate does contact Rivian and a few outside services, such as map tiles and optional
address and weather lookups. [Privacy and security](https://rivianmate.org/docs/privacy-security)
lists each one and what it receives.

Report vulnerabilities privately, as described in the [security policy](SECURITY.md).

## Getting help and contributing

- **Questions:** check the [FAQ](https://rivianmate.org/docs/faq) or ask on
  [Discord](https://rivianmate.org/discord).
- **Bugs and feature requests:** open an
  [issue](https://github.com/blike/rivianmate/issues/new/choose).
- **Code and docs:** read [CONTRIBUTING.md](CONTRIBUTING.md) first. Demo mode simulates a vehicle,
  so you can work on RivianMate without a Rivian account.

## Data Sources

RivianMate uses these free services and open datasets. The same credits appear in the app under
**Settings → About**.

- **Map data and addresses:** © [OpenStreetMap](https://www.openstreetmap.org/copyright)
  contributors, available under the Open Database License (ODbL).
- **Map tiles:** [OpenFreeMap](https://openfreemap.org/), built with
  [OpenMapTiles](https://openmaptiles.org/).
- **Address lookups:** [Nominatim](https://nominatim.org/).
- **Outside temperature:** weather model data by [Open-Meteo.com](https://open-meteo.com/), licensed
  under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). RivianMate interpolates it along
  each drive's route and averages it over the drive.

## License

Copyright © 2026 Mitch Vitale and contributors.

RivianMate is free and open-source software licensed under the **GNU General Public License v3.0
(GPL-3.0)**.

You are free to use, modify, and redistribute the software under the terms of this license. See
[LICENSE](LICENSE) for the complete license text.

The software is provided without warranty.

## Disclaimer

RivianMate is an independent, community-developed project and is not affiliated with, sponsored by,
or endorsed by Rivian Automotive, Inc. or any other vehicle manufacturer, software project, or
third-party service.

RivianMate relies on unofficial Rivian APIs that may change or become unavailable without notice.
Functionality and compatibility are not guaranteed.

Use at your own risk.
