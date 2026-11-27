"""Verify the built application and API on their shared Nginx origin."""

import argparse
import json
import re
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:3000")
    base = parser.parse_args().url.rstrip("/")

    def get(path: str, expected_status: int = 200) -> tuple[bytes, dict[str, str]]:
        request = Request(base + path, headers={"User-Agent": "ProcessFactory-Smoke"})
        try:
            response = urlopen(request, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            assert response.status == expected_status, f"{path}: HTTP {response.status}"
            return response.read(), {key.lower(): value for key, value in response.headers.items()}

    index, headers = get("/")
    html = index.decode("utf-8")
    assert "text/html" in headers.get("content-type", ""), "Root must serve HTML"
    assert re.search(r'<html\b[^>]*\blang=["\']ru["\']', html), "Russian document expected"
    _, entry_headers = get("/index.html")
    assert "no-cache" in entry_headers.get("cache-control", ""), "HTML must be revalidated"
    fallback, _ = get("/smoke-spa-route")
    assert fallback == index, "SPA deep link must return the application entry"
    asset = re.search(r'["\'](/assets/[^"\']+\.(?:js|css))["\']', html)
    assert asset, "Built content-hashed asset expected"
    _, asset_headers = get(asset.group(1))
    assert "immutable" in asset_headers.get("cache-control", ""), "Hashed assets must be immutable"

    ready, api_headers = get("/api/health/ready")
    assert json.loads(ready).get("db") == "connected", "Database readiness expected"
    assert "no-store" in api_headers.get("cache-control", ""), "API responses must not be cached"
    get("/api/health")
    docs, _ = get("/api/docs")
    assert b"/api/openapi.json" in docs, "Swagger must use the API-prefixed schema"
    schema, _ = get("/api/openapi.json")
    assert "/api/projects" in json.loads(schema).get("paths", {}), "Project endpoints absent"
    get("/api/projects", 401)

    manifest, manifest_headers = get("/manifest.webmanifest")
    assert json.loads(manifest).get("lang") == "ru", "Russian PWA manifest expected"
    assert "no-cache" in manifest_headers.get("cache-control", ""), "Manifest must be revalidated"
    worker, worker_headers = get("/sw.js")
    assert worker and "no-cache" in worker_headers.get("cache-control", ""), "Service worker must be revalidated"
    print("PASS: SPA, hashed assets, API/DB, auth boundary, Swagger and PWA on one origin")


if __name__ == "__main__":
    main()
