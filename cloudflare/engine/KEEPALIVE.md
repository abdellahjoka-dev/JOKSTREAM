# Keep-alive runbook

Cron: `*/10 * * * *` (UTC). Target is the non-secret health endpoint configured as `TULIPROX_HEALTH_URL` on the isolated Worker.

The health request must be cheap and must not trigger catalogue synchronization. Logs may contain only task, success, HTTP status, and elapsed milliseconds. Never log the full URL, response body, query string, or authorization material.

The ping is best-effort, not an uptime guarantee. A successful request prevents Render inactivity sleep only when delivered within the sleep window. It does not prevent deploys, crashes, maintenance restarts, or ephemeral-file loss.
