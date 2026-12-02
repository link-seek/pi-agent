#!/usr/bin/env python3
"""Create the Cloudflare Access app + email allow policy for pi.linkseek.net.cn.

Uses CLOUDFLARE_API_TOKEN from the environment. Idempotent: reuses an existing
app for the same domain and an existing policy with the same name.
"""
import json
import os
import sys
import urllib.error
import urllib.request

ACCOUNT = "47ce24ced58f17c9fb15351adcbe67d4"
DOMAIN = "pi.linkseek.net.cn"
APP_NAME = "Pi Agent"
POLICY_NAME = "pi-agent-allowed-emails"
EMAILS = ["122306789@qq.com", "xieyucheng@outlook.com"]
TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN")
if not TOKEN:
    sys.exit("CLOUDFLARE_API_TOKEN is not set")


def call(method, path, body=None):
    url = f"https://api.cloudflare.com/client/v4{path}"
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {TOKEN}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode() or "{}")


if "--delete" in sys.argv:
    status, body = call("GET", f"/accounts/{ACCOUNT}/access/apps?per_page=100")
    if status != 200:
        sys.exit(f"list apps failed: {status} {json.dumps(body)[:500]}")
    for candidate in body.get("result") or []:
        if candidate.get("domain") == DOMAIN:
            status, deleted = call(
                "DELETE", f"/accounts/{ACCOUNT}/access/apps/{candidate['id']}"
            )
            print("delete app:", candidate["id"], status, json.dumps(deleted)[:300])
    print("DONE")
    sys.exit(0)

status, body = call("GET", f"/accounts/{ACCOUNT}/access/organizations")
print("organizations:", status, json.dumps(body)[:500])
if status != 200:
    sys.exit("Access API unavailable for this token; cannot configure Access")
status, body = call("GET", f"/accounts/{ACCOUNT}/access/apps?per_page=100")
if status != 200:
    sys.exit(f"list apps failed: {status} {json.dumps(body)[:500]}")
apps = body.get("result") or []
app = next((a for a in apps if a.get("domain") == DOMAIN), None)
if app is None:
    status, body = call(
        "POST",
        f"/accounts/{ACCOUNT}/access/apps",
        {
            "name": APP_NAME,
            "domain": DOMAIN,
            "type": "self_hosted",
            "session_duration": "24h",
            "app_launcher_visible": False,
            "auto_redirect_to_identity": False,
        },
    )
    print("create app:", status, json.dumps(body)[:500])
    if status not in (200, 201):
        sys.exit("create app failed")
    app = body["result"]
else:
    print("reusing app", app["id"])

policies = app.get("policies") or []
status, body = call("GET", f"/accounts/{ACCOUNT}/access/apps/{app['id']}/policies?per_page=100")
if status == 200:
    policies = body.get("result") or []
policy = next((p for p in policies if p.get("name") == POLICY_NAME), None)
if policy is None:
    status, body = call(
        "POST",
        f"/accounts/{ACCOUNT}/access/apps/{app['id']}/policies",
        {
            "name": POLICY_NAME,
            "decision": "allow",
            "include": [{"email": {"email": email}} for email in EMAILS],
        },
    )
    print("create policy:", status, json.dumps(body)[:500])
    if status not in (200, 201):
        sys.exit("create policy failed")
else:
    print("policy exists", policy["id"])

print("APP_ID", app["id"])
print("DONE")
