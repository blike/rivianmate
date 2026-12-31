---
title: Privacy & security
description: What RivianMate stores, how it's protected, and what it sends elsewhere.
---

# Privacy & security

RivianMate is built to keep your vehicle data under your control.

## What's protected, and how

- **Local storage.** Vehicle data and history are stored in your own PostgreSQL database.
- **Encrypted tokens.** Your Rivian password is used to sign in and never stored. The tokens Rivian
  returns are encrypted with AES-256-GCM using your `APP_SECRET`.
- **App password.** The web interface is protected by a password hashed with scrypt, and sign-in
  attempts are throttled.
- **Scoped API keys.** [RivianMate API](./integrations/api.md) keys are strictly read-only, stored
  as SHA-256 hashes, optionally expire, and can be revoked anytime under **Settings → Security**.
- **Read-only vehicle access.** RivianMate never sends commands to the vehicle.
- **Isolated database.** The bundled PostgreSQL is reachable only inside the Docker network.
- **No telemetry.** RivianMate doesn't send your data to any RivianMate-run analytics or cloud
  service.
- **Clean logs.** Logs never include tokens, API keys, passwords, your email or vehicle locations.

## Outside services

RivianMate connects to:

| Service                                                | Why                                                                                                               | Optional |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------- |
| Rivian                                                 | Vehicle data and sign-in                                                                                          | No       |
| [OpenFreeMap](https://openfreemap.org/)                | Map tiles, loaded by your browser                                                                                 | No       |
| [Nominatim](https://nominatim.org/) (OpenStreetMap)    | Addresses for where drives start and end, and charges away from saved places; place search when saving a location | Yes      |
| [Open-Meteo](https://open-meteo.com/)                  | The weather on each drive                                                                                         | Yes      |
| Your [TeslaMate](./integrations/teslamate.md) database | Tesla vehicles, read-only, if you add one                                                                         | Yes      |
| Discord or your Apprise server                         | Notifications, if you set them up                                                                                 | Yes      |
| A language model you choose                            | AI Assistant, if you turn it on                                                                                   | Yes      |

Choose address and weather lookups during setup, or later under **Settings → General → Outside
services**:

- **Addresses** sends where each drive starts and ends. When off, places you haven't saved show as
  coordinates.
- **Weather** sends a point every 10 minutes along each drive, and the drive's date. It doesn't send
  times of day: your server matches the readings to the drive's times. When off, drives have no
  weather.

Neither sends your account, name or vehicle details. Place search runs only when you search.

**[AI Assistant](./configuration/ai-assistant.md)** is off until you choose a model under **Settings
→ AI Assistant**. It works with any OpenAI-compatible API, so the model can run on your own network.
RivianMate sends it:

- Your question, and the earlier questions and answers in the same conversation.
- Today's date, and the first and last dates you have drives, charges and readings for.
- The figures looked up to answer: dates, part of the day, distances, durations, drive modes,
  energy, efficiency, costs, outside temperature, height climbed and descended, battery, range and
  tire readings, charge limit, odometer, software version, when the vehicle last reported, and
  whether charging was at home. "Data used" under each answer shows these.

**Include places and names** adds where drives started and ended and where you charged, with
addresses and towns, start times, saved places, driver names, and your vehicle's name. It's on by
default for a model on your own network and off for any other, and you can change it either way.
When off, none of these are sent. RivianMate goes by the server's address, so turn it off if a
server on your network passes questions on to a cloud service.

Coordinates, the routes you took, your VIN and your Rivian account are never looked up. Anything you
type in a question is sent as you typed it. The model can only ask for a fixed set of figures, read
in transactions that PostgreSQL refuses to write in. Conversations aren't saved.

## Hardening checklist

- Keep RivianMate behind [HTTPS or a private network](./installation/reverse-proxy.md); never
  forward port 4000 to the internet.
- Use a strong `POSTGRES_PASSWORD` and a random `APP_SECRET`.
- Give anything else that reads the database a [read-only user](./integrations/overview.md), and use
  revocable read-only [API keys](./integrations/api.md) for widgets and scripts.
- Keep backups somewhere safe: they contain your location history and encrypted tokens.
- Stay on the latest release. Only the latest is supported with security fixes.

## Reporting a vulnerability

Don't open a public issue. Report it privately through
[GitHub's security advisories](https://github.com/blike/rivianmate/security/advisories/new). The
[security policy](https://github.com/blike/rivianmate/security/policy) says what's in scope and what
to include.
