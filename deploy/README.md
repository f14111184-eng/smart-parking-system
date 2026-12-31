# Local read-only operation and oneM2M deployment

## Run in WSL

Use separate terminals. Install the candidate backend dependencies in a fresh environment:

```sh
cd backend
uv venv --python 3.14.7 .venv
uv pip install --python .venv/bin/python -r requirements-candidate.txt
uv pip check --python .venv/bin/python
```

The dependency pins come from metadata in the delivered backend environment. They were installed on WSL CPython 3.14.7. This is a direct-dependency list, not a transitive lock. Do not copy the original virtual environment.

Windows users can run the verified native frontend and Mock steps in the README. Use WSL for the backend verification commands below. When verifying the Vite-to-FastAPI loopback proxy, run both processes in the same network environment.

### Isolated test with no real CSE

Run from `backend/` after installing frontend dependencies in `frontend/`:

```sh
PARKING_TEST_FRONTEND_PROXY=1 .venv/bin/python -m unittest discover -s tests -v
```

The test binds ephemeral loopback ports for a fixture CSE, FastAPI, and optionally Vite. It uses the repository's synthetic ParkingData and FeeData. The test proves that no schedules start, refresh is rejected, FeeData falls back past an invalid CIN, and one shared SSE connection receives both notifications. The fixture implements enough HTTP to exercise the client contracts. It does not implement a real CSE or simulate RemoteCSE registration.

### Use a provisioned isolated CSE

1. Provision an isolated CSE topology first. Copy `backend/.env.example` to a private `backend/.env` and supply verified values for `ONEM2M_BASE_URL`, `MN_CSE_BASE_URL`, `ONEM2M_CROSS_CSE_PATH`, `ONEM2M_ORIGIN`, and callback settings. Keep `PARKING_READ_ONLY=1`. The cross-CSE addressing example retains the names from the delivered source and must match the isolated topology.
2. From `backend/`, run `PARKING_READ_ONLY=1 .venv/bin/python -m uvicorn gateway.api_server:app --host 127.0.0.1 --port 8000`. Without CSE configuration, the process can start in read-only mode but data reads report a configuration error. The notification handler remains available for verification and SSE hints. Keep it on a trusted test network and restrict it to the CSE before wider deployment. CORS is not authentication.
3. From `frontend/`, run:

   ```sh
   unset PARKING_REMOTE_UPSTREAM
   PARKING_LOCAL_UPSTREAM=http://127.0.0.1:8000 PARKING_ENABLE_REMOTE_REFRESH=0 \
     npm run dev -- --config vite.remote.config.ts --host 127.0.0.1 --port 5191 --strictPort
   ```

4. Open [local API mode](http://127.0.0.1:5191/?source=remote). Both processes must be able to use the same loopback network. In PowerShell set `$env:PARKING_LOCAL_UPSTREAM` and `$env:PARKING_ENABLE_REMOTE_REFRESH`, remove `Env:PARKING_REMOTE_UPSTREAM` if set, and run the same Vite command with `npm.cmd`. This proxy forwards only the three read routes. It never forwards Notification or refresh.

## Resource bootstrap for a disposable CSE

The script checks each named resource before creating it. It preserves existing resources and stops on conflicts. It creates the SmartParking AE, the ParkingData and FeeData containers, then a child-creation Subscription under each container. It neither writes CINs nor registers a RemoteCSE. Match the script's oneM2M release header and resource attributes against the chosen CSE implementation before isolated apply.

From `backend/`, inspect the dry-run plan:

```sh
.venv/bin/python -m gateway.init_onem2m \
  --base http://127.0.0.1:8282/~/mn-cse/mn-name \
  --callback http://host.docker.internal:8000/api/notifications
```

The names and ports are examples. When a disposable CSE is confirmed at the target port and its callback is reachable, add `--apply-isolated` and set the private test origin. This option writes resources. The script accepts only an explicit loopback CSE address. A local port forwarded to a production CSE must never be used for this test. Check the container's retention and access policy separately before writing any snapshots.

## Deployment verification still required

- Obtain the CSE distribution, approved Docker image/tag or digest, Compose/service settings, exposed port and data-volume layout. Review these before starting or changing containers. Docker Desktop's Linux daemon was unavailable during this review.
- Confirm MN-CSE and IN-CSE IDs and CSEBase names. Provision and inspect the RemoteCSE registration and verify that the IN-CSE can reach the advertised MN-CSE point of access. An HTTP GET through the configured SP-relative path must return the same synthetic CIN as a direct MN-CSE read.
- Verify the callback from the CSE container or VM. Its loopback address refers to that container or VM. Use the documented host gateway or a trusted private network address where applicable. Check that the subscription verification callback reaches FastAPI, then observe one Notification per synthetic resource update and the corresponding SSE events. Do not broaden the API bind or firewall scope until this path is agreed.
- JVM options such as `-Dname=value` and `-Xmx512m` precede `-jar`. Application arguments follow the JAR name. Generic syntax is `java -Dname=value -Xmx512m -jar <cse.jar> <application-arguments>`. Confirm the real Java requirement, JAR, and flags from the CSE owner before using the example. The original teammate document and the exact Java command were unavailable for comparison.
- Confirm the backend dependency baseline, production authorization, credentials, data redistribution terms and notification settings with the maintainer. Keep the repository Private.
