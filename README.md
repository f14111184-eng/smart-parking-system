# Smart Parking System

## Project Overview

Smart Parking System is a parking recommendation prototype for the area around National Cheng Kung University (NCKU) in Tainan. The React frontend combines parking availability, straight-line distance, and eligible fee estimates. The backend prepares parking snapshots from municipal SOA and TDX data, stores snapshots in oneM2M, and serves updates through FastAPI.

Start with the bundled synthetic data or the local Mock API. Both modes run without a TDX account, a oneM2M server, or an ngrok tunnel.

## Features

- **Map and location:** Browse parking markers and details on an OpenStreetMap map. When browser location is available, use it for straight-line distances. The app falls back to the reference center when location is unavailable.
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

## Screenshots

All screenshots were captured from the running application with synthetic parking data. Browser geolocation was disabled for these captures.

| Map and ranking | Recommendation weights |
| --- | --- |
| ![Map with six synthetic parking lots and a ranked list](docs/screenshots/map-and-ranking.png) | ![Distance-priority preset with requested and effective weights](docs/screenshots/recommendation-weights.png) |

| Conditional reference estimate | Mock SSE update |
| --- | --- |
| ![Conditional parking estimate with its assumptions and limitations](docs/screenshots/conditional-estimate.png) | ![Mock SSE connected and the ranking updated after a lot filled up](docs/screenshots/mock-sse-update.png) |

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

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

The Python backend entry point is `gateway.api_server:app`, relative to `backend/`. Its [candidate dependencies](backend/requirements-candidate.txt), Python version, and CSE provisioning need maintainer confirmation. Starting the delivered backend starts refresh jobs.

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
| Local | [Open the local app](http://127.0.0.1:5173/) after starting Vite. | Bundled synthetic snapshots. |
| Mock | From a second terminal in `frontend/`, run `node.exe scripts/mock-sse-demo.mjs` on Windows or `node scripts/mock-sse-demo.mjs` in WSL. Then [open Mock mode](http://127.0.0.1:5173/?source=mock). | Local Mock HTTP API and SSE on port 8001. Type `full`, `recover`, or `fees` in the Mock terminal to trigger simulated changes. |
| Read-only backend | Start Vite with the HTTPS proxy configuration below and [open API mode](http://127.0.0.1:5191/?source=remote). | Snapshots and SSE from an authorized HTTPS backend. |

The Mock server allows browser origins on port 5173 for `127.0.0.1` and `localhost`. Use free ports and stop each service in its own terminal with `Ctrl+C`. The standard production build produces static frontend files. Mock and backend proxy modes are Vite development entry points.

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

The browser reaches the read routes through `/backend`. Published event payloads trigger fixed GET routes. Keep credentials out of `VITE_*` variables. See [API contracts](contracts/README.md) for the manual refresh response discrepancy.

## Testing

From `frontend/`, run:

```bash
npm run check
npm test
npm run build
```

In Windows PowerShell, use `npm.cmd` for the same commands. The release candidate passed **446 tests across 23 files**, TypeScript checks, and the production build. Windows browser verification covered local and Mock modes. It used simulated location and synthetic data. See the [verification notes](docs/RELEASE-PREP.md).

## Known Limitations

- The demo has six synthetic lots. Availability and prices are illustrative, and distance is straight-line.
- Conditional reference prices depend on accepted assumptions and may differ from actual charges. Unsupported rules or missing evidence can leave an estimate unavailable.
- Full deployment requires Python dependency confirmation, CSE initialization, access controls, subscriptions, and joint verification of the notification chain. Manual refresh stays disabled in the read-only workflow while the response contract is reconciled.
- Open-source licensing for the project and permission to redistribute production data remain pending. See the [release preparation notes](docs/RELEASE-PREP.md). Map attribution is displayed in the app.

## Contributors

See the repository commit history for recorded contributors. Project roles include frontend and recommendation development, and backend integration for SOA, TDX, FastAPI, and oneM2M.
