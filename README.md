# Smart Parking System

## Project Overview

Smart Parking System is a parking recommendation prototype for the area around National Cheng Kung University (NCKU) in Tainan. The React frontend combines parking availability, straight-line distance, and eligible fee estimates. The backend prepares parking snapshots from municipal SOA and TDX data, stores snapshots in oneM2M, and serves updates through FastAPI.

The app defaults to official parking information. When the official API is unavailable, the app can display a clearly marked bundled historical sample. Use the separate Mock API demo to explore simulated updates without a TDX account, a oneM2M server, or an ngrok tunnel.

## Features

- **Map and location:** Browse parking markers and details on an OpenStreetMap map. When browser location is available, use it for straight-line distances. The app falls back to the reference center when location is unavailable.
- **Driving directions:** Open Google Maps from any ranked parking row or its map popup. The app sends only the lot coordinates as the destination. See the [navigation guide](docs/NAVIGATION.md).
- **Recommendations:** Choose a preset for distance, availability, or cost. The interface shows requested and effective weights, and explains why a lot is excluded or why the fee weight is disabled.
- **Fee estimates:** Strict estimates require applicable, verified rules. A conditional reference estimate requires the user to accept the applicable assumptions and is excluded from recommendation scoring. If there is no trustworthy fee for every eligible lot, the engine can fall back to distance and availability.
- **Data freshness and updates:** Display the age or uncertainty of availability data. In API modes, server-sent events (SSE) trigger a fresh GET for the affected data. The Mock console can simulate full lots and fee changes.

## System Architecture

Solid arrows show data paths represented in the delivered code. Dashed arrows show the oneM2M notification delivery path that requires Subscription provisioning and end-to-end verification.

```mermaid
flowchart LR
    SOA["Tainan municipal SOA"] --> Gateway["Python download, normalization and TDX matching"]
    TDX["TDX parking metadata and car availability"] --> Gateway
    Gateway -->|Publish ParkingData CIN| MN["MN-CSE: SmartParking AE and data containers"]
    Fee["Structured FeeData snapshot"] --> Validate["Fee validation and publication tool"]
    Validate -->|Publish FeeData CIN| MN
    MN -->|Cross-CSE snapshot retrieval| IN["IN-CSE"]
    IN -->|ParkingData and FeeData snapshots| API["FastAPI gateway"]
    MN -.-> Subscription["Container Subscription: provisioning required"]
    Subscription -.->|Notification| API
    API -->|GET parking and fees| Proxy["Same-origin Vite proxy"]
    API -->|SSE update notices| Proxy
    Proxy --> App["React frontend: adapters, freshness and fee preview"]
    App --> Engine["Recommendation engine"]
```

The API exposes read and notification handlers, and the backend includes ContentInstance (CIN) upload tools. A fresh deployment still needs confirmed CSE topology, AE and container setup, permissions, and subscriptions. See the [deployment prerequisites](deploy/README.md) and [API contracts](contracts/README.md).

Local validation replaces the CSE with a synthetic HTTP fixture. The read-only API and same-origin proxy exercise ParkingData, FeeData and both event types without contacting SOA, TDX or a deployed CSE. Browser demonstrations may also run against the standalone Mock API.

## Screenshots

All screenshots were captured from the running application with synthetic parking data. Browser geolocation was disabled for these captures.

| Map and ranking | Recommendation weights |
| --- | --- |
| ![Map with six synthetic parking lots and a ranked list](docs/screenshots/map-and-ranking.png) | ![Distance-priority preset with requested and effective weights](docs/screenshots/recommendation-weights.png) |

| Conditional reference estimate | Mock SSE update |
| --- | --- |
| ![Conditional parking estimate with its assumptions and limitations](docs/screenshots/conditional-estimate.png) | ![Mock SSE connected and the ranking updated after a lot filled up](docs/screenshots/mock-sse-update.png) |

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

See the [final verification record](docs/APP-18-FINAL-VERIFY.md) for the latest screenshots, acceptance matrix and deployment status.

## Project Structure

```text
.
├── README.md
├── frontend/
│   ├── .env.example
│   ├── FeeData.draft.json
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── vite.remote.config.ts
│   ├── scripts/
│   │   └── mock-sse-demo.mjs
│   ├── src/
│   │   ├── adapters/
│   │   ├── api/
│   │   ├── components/
│   │   ├── config/
│   │   ├── fee/
│   │   ├── recommendation/
│   │   ├── services/
│   │   ├── types/
│   │   ├── main.tsx
│   │   ├── parking_live.json
│   │   └── parking_sample.json
│   └── tests/
│       └── fixtures/
├── backend/
│   ├── .env.example
│   ├── config.py
│   ├── gateway/
│   │   └── api_server.py
│   ├── requirements-candidate.txt
│   └── schemas/
├── contracts/
│   └── README.md
├── deploy/
│   └── README.md
└── docs/
    ├── RELEASE-PREP.md
    └── screenshots/
```

## Requirements

| Environment | Verified frontend toolchain |
| --- | --- |
| Windows PowerShell | Node.js 24.21.0 and npm 11.19.0 |
| WSL | Node.js 22.23.3 and npm 10.9.9 |

Use a modern browser. Install dependencies in the environment that runs the frontend. OpenStreetMap tiles require network access. Browser geolocation requires permission and a secure context such as loopback or HTTPS.

The Python backend entry point is `gateway.api_server:app`, relative to `backend/`. The [candidate dependencies](backend/requirements-candidate.txt) were installed in a fresh WSL CPython 3.14.7 environment. The maintainer's exact dependency list and CSE provisioning still need confirmation. Read-only mode is the default and skips both refresh jobs.

## Usage

Run one of the following from the repository root.

**Windows PowerShell**

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

**WSL**

```bash
cd frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

| Mode | How to open it | Data |
| --- | --- | --- |
| Official (default) | Open the app with the configured [read-only proxy](#api-integration). Bare Vite shows the historical fallback and an API configuration notice. | Official API, with last successful data retained on failures. The bundled historical sample is shown after an initial failure. |
| Mock | From a second terminal in `frontend/`, run `node.exe scripts/mock-sse-demo.mjs` on Windows or `node scripts/mock-sse-demo.mjs` in WSL. Then [open Mock mode](http://127.0.0.1:5173/?source=mock). | Local Mock HTTP API and SSE on port 8001. Type `full`, `recover`, or `fees` in the Mock terminal to trigger simulated changes. |
| Read-only backend | Start Vite with the HTTPS proxy configuration below and [open API mode](http://127.0.0.1:5191/). | Snapshots and SSE from an authorized HTTPS backend. |
| Local read-only backend | Start FastAPI in read-only mode on the same host as Vite and use the loopback proxy described below. | Snapshots from the configured isolated CSE and live SSE. |

The mode selector offers official parking information and Mock demo. Existing development URLs `?source=sample`, `?source=legacy`, `?snapshot=legacy`, `?source=remote` and `?source=mock` remain supported. Mock allows browser origins on port 5173 for `127.0.0.1` and `localhost`. Use free ports and stop each service with `Ctrl+C`. Static deployments must provide the same-origin `/backend` routes to use official mode. See the [data source and freshness guide](docs/DATA-SOURCES.md).

## API Integration

From `frontend/`, replace `https://backend.example.com` with the authorized HTTPS origin. The read-only proxy forwards the routes below and keeps refresh disabled.

**Windows PowerShell**

```powershell
$env:PARKING_REMOTE_UPSTREAM = 'https://backend.example.com'
$env:PARKING_ENABLE_REMOTE_REFRESH = '0'
npm.cmd run dev -- --config vite.remote.config.ts --host 127.0.0.1 --port 5191 --strictPort
```

**WSL**

```bash
PARKING_REMOTE_UPSTREAM=https://backend.example.com PARKING_ENABLE_REMOTE_REFRESH=0 \
  npm run dev -- --config vite.remote.config.ts --host 127.0.0.1 --port 5191 --strictPort
```

| Method and path | Purpose |
| --- | --- |
| `GET /api/parking` | Read a ParkingData snapshot. |
| `GET /api/fees` | Read a FeeData snapshot. |
| `GET /api/parking/events` | Open an SSE stream for parking and fee change notices. |
| `POST /api/notifications` | Backend callback for oneM2M. This route stays outside the frontend proxy. |

For a same-machine setup, unset `PARKING_REMOTE_UPSTREAM` and use the process variable `PARKING_LOCAL_UPSTREAM=http://127.0.0.1:8000` with the same Vite config. The local proxy accepts only literal loopback HTTP with an explicit port and disables refresh. The HTTPS mode retains TLS verification. The browser accesses fixed read routes through `/backend` and SSE notices trigger fresh GETs. Keep credentials out of `VITE_*` variables. See the [API contracts](contracts/README.md) and [read-only backend instructions](deploy/README.md).

## Testing

From `frontend/`, run:

```bash
npm run check
npm test
npm run build
```

In Windows PowerShell, use `npm.cmd` for the same commands. The current frontend suite contains **470 tests across 25 files**, including API refresh, navigation, source selection and freshness regression cases. Use the [isolated integration guide](deploy/README.md) for the backend HTTP and proxy tests.

## Known Limitations

- The demo has six synthetic lots. Availability and prices are illustrative, and distance is straight-line.
- Conditional reference prices depend on accepted assumptions and may differ from actual charges. Unsupported rules or missing evidence can leave an estimate unavailable.
- Full deployment requires maintainer confirmation of the dependency baseline, CSE initialization, access controls, subscriptions, and joint verification of the notification chain. Manual refresh stays disabled in read-only mode.
- Tainan Open Data and TDX have separate reuse conditions: published data and derivatives require the applicable attribution, and TDX datasets require review of their no-review or review-required status. See the [data-source and licensing guide](docs/DATA-SOURCES.md) and [release preparation notes](docs/RELEASE-PREP.md). Map attribution is displayed in the app.

## License

The project source code is licensed under the [MIT License](LICENSE). This license applies to the project code and documentation supplied by the rights holders. It does not grant rights to SOA, TDX, Eclipse OM2M, OpenStreetMap, or third-party package data or software; see [Third-Party Notices](THIRD-PARTY-NOTICES.md) and [Data Sources](docs/DATA-SOURCES.md).

## Contributors

See the repository commit history for recorded contributors. Project roles include frontend and recommendation development, and backend integration for SOA, TDX, FastAPI, and oneM2M.
