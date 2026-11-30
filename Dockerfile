# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# Perdura — production image: one container serves the built UI and the API on
# a single origin (port 8000). Put a TLS-terminating, authenticating reverse
# proxy in front of it (see docker-compose.yml + deploy/Caddyfile). The app has
# no authentication of its own, so it must never be exposed to a network
# without that proxy. See docs/DEPLOYMENT.md.
# ---------------------------------------------------------------------------

# --- Stage 1: build the React/Vite frontend into static assets --------------
FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS frontend
# Version stamped into the UI footer (pass --build-arg APP_VERSION=x.y.z).
ARG APP_VERSION=dev
ARG APP_COMMIT=dev
ARG APP_BUILD_TIMESTAMP=dev
ARG APP_VERIFICATION_REPORT_SHA256
ARG APP_VERIFICATION_RUN_URL
ENV VITE_APP_VERSION=$APP_VERSION \
    VITE_APP_COMMIT=$APP_COMMIT \
    VITE_BUILD_TIMESTAMP=$APP_BUILD_TIMESTAMP \
    VITE_BUILD_VERIFICATION_REPORT_SHA256=$APP_VERIFICATION_REPORT_SHA256 \
    VITE_BUILD_VERIFICATION_RUN_URL=$APP_VERIFICATION_RUN_URL
WORKDIR /build
# Install deps first (cached unless package manifests change).
COPY gui/frontend/package.json gui/frontend/package-lock.json ./
RUN npm ci
# Build the SPA -> /build/dist (Vite outputs to <root>/dist).
COPY gui/frontend/ ./
RUN npm run build

# --- Stage 2: Python runtime that serves API + the built dist ---------------
# The same locked image is built natively for Linux x86-64 and ARM64.
FROM python:3.13.14-slim-bookworm@sha256:67a1e1f215ccda113cfc024e8639049257e88f273898f595b61476d128d387e8 AS runtime

# Update all installed Bookworm packages so newly patched base dependencies
# are covered without maintaining a package allowlist. Conservative upgrade
# does not install or remove packages. Verify known security floors below;
# CI retains the resulting installed inventory and scans both architectures.
RUN apt-get update \
    && apt-get upgrade --yes --no-install-recommends \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' apt)" ge '2.6.2' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libapt-pkg6.0)" ge '2.6.2' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpam0g)" ge '1.5.2-6+deb12u3' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpam-runtime)" ge '1.5.2-6+deb12u3' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpam-modules)" ge '1.5.2-6+deb12u3' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpam-modules-bin)" ge '1.5.2-6+deb12u3' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libpcre2-8-0)" ge '10.42-1+deb12u2' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libssl3)" ge '3.0.22-1~deb12u2' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libzstd1)" ge '1.5.4+dfsg2-5+deb12u1' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' openssl)" ge '3.0.22-1~deb12u2' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' perl-base)" ge '5.36.0-7+deb12u4' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' zlib1g)" ge '1:1.2.13.dfsg-1+deb12u1' \
    && rm -rf /var/lib/apt/lists/*

# Keep the resolver version identical to pyproject.toml and CI. Dependencies
# are still installed from the checked-in lock; uv is only the installer here.
COPY --from=ghcr.io/astral-sh/uv:0.11.29@sha256:eb2843a1e56fd9e30c7276ce1a52cba86e64c7b385f5e3279a0e08e02dd058fc /uv /uvx /bin/

# Version reported by /api/v1/version and /api/v1/health.
ARG APP_VERSION=dev
ARG APP_COMMIT=dev
ARG APP_BUILD_TIMESTAMP=dev
ARG APP_VERIFICATION_REPORT_SHA256
ARG APP_VERIFICATION_RUN_URL

# Headless matplotlib (the reliability library imports pyplot); no bytecode
# files, unbuffered logs.
ENV MPLBACKEND=Agg \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_PYTHON_DOWNLOADS=never \
    WEB_CONCURRENCY=4 \
    PERDURA_VERSION=$APP_VERSION \
    PERDURA_COMMIT=$APP_COMMIT \
    PERDURA_BUILD_TIMESTAMP=$APP_BUILD_TIMESTAMP \
    PERDURA_VERIFICATION_REPORT_SHA256=$APP_VERIFICATION_REPORT_SHA256 \
    PERDURA_VERIFICATION_RUN_URL=$APP_VERIFICATION_RUN_URL \
    PERDURA_DISTRIBUTION_CHANNEL=container \
    PERDURA_REFERENCE_DIRECTORY=/references \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

# Install the library and application dependencies atomically from the exact
# universal lock. --no-build + --no-cache verifies that every third-party
# dependency is available as a wheel for the declared container target.
COPY pyproject.toml uv.lock README.md LICENSE ./
# src/perdura_app/data contains citation metadata, never reference PDFs.
# Optionally bind-mount user-supplied PDFs read-only at /references.
COPY src/ src/
COPY gui/backend/ gui/backend/
# pip/setuptools/wheel are inherited build tools, not runtime dependencies.
# Removing them reduces the final attack surface and prevents stale vendored
# packages in the base image from being mistaken for application packages.
RUN /usr/local/bin/python -c "import sys; assert sys.version_info[:3] == (3, 13, 14), sys.version" \
    && uv sync --locked --python /usr/local/bin/python --extra app --no-dev \
        --no-install-project --no-build --no-cache \
    && uv sync --locked --python /usr/local/bin/python --extra app --no-dev --no-cache \
    && /usr/local/bin/python -m pip uninstall --yes pip setuptools wheel

# The built SPA goes exactly where main.py's _find_static_dir() looks:
# <backend>/../frontend/dist == /app/gui/frontend/dist.
COPY --from=frontend /build/dist/ gui/frontend/dist/

# Run unprivileged.
RUN useradd --create-home --uid 10001 perdura \
    && chown -R perdura:perdura /app
USER perdura
RUN /app/.venv/bin/python -c "import os, sys; assert os.getuid() == 10001; assert sys.version_info[:3] == (3, 13, 14), sys.version"

WORKDIR /app/gui/backend
EXPOSE 8000

# Liveness: the slim image has no curl, so probe with Python.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=4).status==200 else 1)"

# Multiple workers = real parallelism across requests (the per-process
# Telcordia reference caches are read-only and safe). No --reload in prod.
CMD ["sh", "-c", "exec uvicorn main:app --host 0.0.0.0 --port 8000 --workers ${WEB_CONCURRENCY:-4}"]
