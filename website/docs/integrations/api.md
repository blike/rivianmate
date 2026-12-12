---
title: RivianMate API
sidebar_label: API
description:
  Read-only JSON endpoints and API keys for dashboard widgets, home automation and scripts.
---

# RivianMate API

RivianMate exposes a small, read-only public API for dashboard widgets (such as
[Homepage](https://gethomepage.dev/)), home automation tools and scripts.

All public endpoints are served from RivianMate's in-memory state cache and local PostgreSQL
database—calling them never polls Rivian's cloud and never wakes your vehicle.

:::note Internal endpoints

RivianMate's web interface uses additional `/api/*` endpoints internally. Those endpoints require a
browser session cookie (API keys receive `403 Forbidden`) and may change shape between releases.

:::

Response TypeScript types are defined in
[`server/src/api-types.ts`](https://github.com/blike/rivianmate/blob/main/server/src/api-types.ts).

## Authentication & creating an API key

Public API requests authenticate with a read-only Bearer API key in the `Authorization` header:

```text
Authorization: Bearer rmk_<secret>
```

### Creating a key

1. Open RivianMate in your browser and go to **Settings → Security → API keys**.
2. Click **Create key**, give it a name (e.g. `Homepage`), and optionally choose an expiration.
3. Copy the `rmk_...` secret immediately—it is shown only once. RivianMate stores a SHA-256 hash in
   PostgreSQL and tracks when each key was last used (updated at most once per minute).

You can create up to **50** keys and revoke any key immediately from **Settings → Security**.

### Behavior and errors

- Keys are accepted **only** in the `Authorization: Bearer <key>` header (not in query parameters).
- Keys are strictly read-only and only work on the public endpoints listed below.
- **Status codes:**
  - `401 Unauthorized` (`{"error":"Not authenticated"}`): missing, invalid, expired, or revoked key.
  - `403 Forbidden` (`{"error":"This endpoint requires a browser session"}`): valid API key sent to
    an internal session-only endpoint.
  - `404 Not Found`: unknown vehicle or no telemetry received yet.

## Public endpoints

| Method | Path                             | Description                                                      |
| ------ | -------------------------------- | ---------------------------------------------------------------- |
| `GET`  | `/api/vehicles`                  | List vehicles (use this to find your vehicle `id`)               |
| `GET`  | `/api/vehicles/:id/summary`      | Flat, unit-converted vehicle snapshot for widgets & integrations |
| `GET`  | `/api/vehicles/:id/render/:view` | Rivian's picture of the vehicle                                  |

The API covers Rivian vehicles only. Tesla vehicles shown in the app aren't included.

For unauthenticated health checks, see [The status endpoint](./overview.md#the-status-endpoint).

### `GET /api/vehicles`

Lists your Rivian vehicles. `renders` names the pictures available from
[`GET /api/vehicles/:id/render/:view`](#get-apivehiclesidrenderview).

```bash
curl -fsS -H "Authorization: Bearer rmk_your_key" \
  "https://rivianmate.example.com/api/vehicles"
```

Example response (`200 OK`, `VehicleDto[]`):

```json
[
  {
    "id": "01-123456789",
    "vin": "7PDSGABA...",
    "name": "Blue",
    "make": "Rivian",
    "model": "R1S",
    "modelYear": 2025,
    "renders": ["three-quarter", "overhead"],
    "source": "rivian"
  }
]
```

### `GET /api/vehicles/:id/summary`

Returns a flat, unit-converted vehicle snapshot tailored for dashboard widgets and scripts.

- **Query parameters:**
  - `units` (optional):
    - `user` (default) — follows **Settings → General → Units**
    - `imperial` — `mi`, `mph`, `°F`, `psi`, `ft`
    - `metric` — `km`, `km/h`, `°C`, `bar`, `m`
- **Errors:** returns `404 Not Found` (`{"error":"No state yet"}`) if no telemetry has been received
  for the vehicle yet.

```bash
curl -fsS -H "Authorization: Bearer rmk_your_key" \
  "https://rivianmate.example.com/api/vehicles/01-123456789/summary?units=user"
```

Example response (`200 OK`, `VehicleSummaryDto`):

```json
{
  "id": "01-123456789",
  "vin": "7PDSGABA...",
  "name": "Blue",
  "make": "Rivian",
  "model": "R1S",
  "modelYear": 2025,
  "source": "rivian",
  "status": "parked",
  "statusLabel": "Parked",
  "online": true,
  "lastSync": "2026-11-24T20:24:53.464Z",
  "batteryLevel": 78.5,
  "batteryLimit": 80,
  "batteryCapacityKwh": 135.2,
  "batteryTemp": 60.8,
  "range": 241.7,
  "odometer": 321.9,
  "speed": 0,
  "altitude": 820,
  "gear": "park",
  "driveMode": "everyday",
  "powerState": "ready",
  "pluggedIn": false,
  "charging": false,
  "chargerState": "charging_ready",
  "timeToEndOfChargeMin": null,
  "chargingPowerKw": null,
  "cabinTemp": 68,
  "targetTemp": 70.7,
  "outsideTemp": 50,
  "tirePressures": {
    "frontLeft": 48,
    "frontRight": 48,
    "rearLeft": 48,
    "rearRight": 47.1
  },
  "locked": true,
  "openClosures": [],
  "gearGuardLocked": true,
  "softwareVersion": "2026.10.01",
  "updateAvailable": null,
  "location": { "lat": 40.5142, "lon": -88.9906, "ts": "2026-11-24T20:24:53.464Z" },
  "units": {
    "distance": "mi",
    "speed": "mph",
    "temperature": "F",
    "pressure": "psi",
    "elevation": "ft"
  }
}
```

### `GET /api/vehicles/:id/render/:view`

Returns Rivian's picture of the vehicle as an image, for each view listed in its `renders`
(`three-quarter` or `overhead`). RivianMate fetches it from Rivian and caches it, so Rivian's own
image links never leave your server. Returns `404 Not Found` for a view the vehicle has no picture
for.

```bash
curl -fsS -H "Authorization: Bearer rmk_your_key" -o r1s.png \
  "https://rivianmate.example.com/api/vehicles/01-123456789/render/three-quarter"
```

## Homepage (`customapi` widget)

Use `GET /api/vehicles/:id/summary` with an API key to display vehicle status in
[Homepage](https://gethomepage.dev/). The icon is RivianMate's own, which it serves without signing
in:

<img
  src="/img/api-homepage.png"
  alt="The RivianMate widget in Homepage, showing battery, range, odometer and status"
  width={336}
/>

```yaml title="services.yaml"
- Vehicles:
    - RivianMate:
        icon: https://rivianmate.example.com/icon.svg
        href: https://rivianmate.example.com
        description: Blue · R1S
        widget:
          type: customapi
          url: https://rivianmate.example.com/api/vehicles/<vehicleId>/summary?units=user
          refreshInterval: 30000
          headers:
            Authorization: Bearer {{HOMEPAGE_VAR_RIVIANMATE_API_KEY}}
          mappings:
            - field: batteryLevel
              label: Battery
              format: percent
            - field: range
              label: Range
              format: number
              suffix: ' mi'
            - field: odometer
              label: Odometer
              format: number
              suffix: ' mi'
            - field: statusLabel
              label: Status
              format: text
```

Replace `<vehicleId>` with the `id` returned by `GET /api/vehicles`, and change the suffixes to
` km` if you use kilometres. Homepage's widget shows up to four fields.

## Glance (`custom-api` widget)

The same endpoint works with [Glance](https://github.com/glanceapp/glance)'s `custom-api` widget.
Glance calls it from its own server, so the URL must be reachable from there. Keep the key in an
environment variable rather than in `glance.yml`:

<img
  src="/img/api-glance.png"
  alt="The RivianMate widget in Glance, showing battery, range and status"
  width={340}
/>

```yaml title="glance.yml"
- type: custom-api
  title: RivianMate
  title-url: https://rivianmate.example.com
  cache: 1m
  url: https://rivianmate.example.com/api/vehicles/<vehicleId>/summary?units=user
  headers:
    Authorization: Bearer ${RIVIANMATE_API_KEY}
  template: |
    <div style="display: flex; align-items: center; gap: 1.5rem">
      <img src="https://rivianmate.example.com/icon.svg" alt="" style="width: 3.2rem; height: 3.2rem; border-radius: 0.8rem">
      <div class="flex justify-between text-center" style="flex: 1">
        <div>
          <div class="color-highlight size-h3">{{ .JSON.Float "batteryLevel" | printf "%.0f" }}%</div>
          <div class="size-h6">BATTERY</div>
        </div>
        <div>
          <div class="color-highlight size-h3">{{ .JSON.Float "range" | printf "%.0f" }} {{ .JSON.String "units.distance" }}</div>
          <div class="size-h6">RANGE</div>
        </div>
        <div>
          <div class="color-highlight size-h3">{{ .JSON.String "statusLabel" }}</div>
          <div class="size-h6">STATUS</div>
        </div>
      </div>
    </div>
```

Glance's `custom-api` widget has no icon setting, so the template shows RivianMate's icon itself;
RivianMate serves it without signing in. Units follow the response, so the range shows `mi` or `km`
without editing the template.
