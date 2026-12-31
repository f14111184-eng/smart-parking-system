# APP-15 integration verification

Scope: the private release candidate. No production scheduler, provider credential, CSE write, or real refresh request was used.

The earlier release review documented the refresh envelope mismatch, an HTTPS-only proxy, automatic startup writes, and missing CSE provisioning. APP-15 validates the refresh response on the frontend, adds a GET-only loopback proxy, defaults the backend to read-only, and provides a dry-run-first bootstrap for disposable resources. The existing ranking and calculation rules were reused.

The supplied document named 後端架構整理資料 (2).md was unavailable in the workspace and accessible attachment locations. The exact teammate pins, startup command and real topology were therefore not independently confirmed. Candidate versions were obtained from the prior delivery's installed metadata. CPython 3.14.7 installed all five direct dependencies and their resolved dependencies in a clean WSL environment, and uv pip check succeeded.

The backend environment template covers the variables currently read by config.py and the TDX client. The corresponding public values are blank or examples. The Docker CLI was present, but its Linux daemon was unavailable. No real RemoteCSE registration, Subscription provisioning, or container callback was verified. The Java launcher was checked with a harmless JVM property; the vendor-specific command was not executed.

Both backend tests passed on CPython 3.14.7 with Vite loopback forwarding enabled. The HTTP test covers both snapshot GETs, invalid FeeData CIN fallback, read-only refresh protection, and both Notification-to-SSE event types. Bootstrap was tested with mocked create, reuse and conflict responses, and the CLI dry run listed five resources without sending a request. These results do not establish compatibility with a specific oneM2M server implementation.

TypeScript, all 450 frontend tests (446 existing and four new), and Production Build passed. The new cases verify the refresh envelope and reranking after the leading lot fills up. Build retained the two existing Zod annotation warnings. The review matched all 13 backend environment names, checked the 14 changed paths for sensitive content, and confirmed that the repository remains Private. Work is left unstaged for review. See [deployment prerequisites](../deploy/README.md).
