# NetPulse — Internet Speed & Latency Analyzer

A precision, zero-dependency internet speed test web application with a custom SVG radial speedometer, real-time throughput canvas graphing, loaded-latency (bufferbloat) diagnostics, capability scoring, and shareable PNG diagnostic cards.

## Features

- **Multi-Stream Real Speed Engine** (`speed-engine.js`)
  - **Ping & Jitter**: Sequential edge probes with DNS/TLS warmup exclusion, min/median/max RTT, RFC-style jitter, and packet-loss tracking.
  - **Download & Upload**: Parallel streaming (`ReadableStream` + `XMLHttpRequest.upload.onprogress`) with warmup exclusion and rolling-window instantaneous throughput.
  - **Loaded Latency (Bufferbloat)**: Measures ping under heavy download and upload load and computes an `A+`–`F` bufferbloat grade plus a connection stability score.
  - **Three Test Modes**:
    - **Internet**: Zero-CORS server-relayed real internet speed test (or direct CORS fallback).
    - **LAN**: Tests local network / localhost server throughput.
    - **Demo**: Interactive offline simulation preview.
- **Precision UI & Visualizations** (`index.html`, `styles.css`, `app.js`, `charts.js`)
  - Non-linear 270° SVG speedometer (`0`–`1000+ Mbps`) with smooth `requestAnimationFrame` spring interpolation.
  - High-DPI live dual-phase throughput `<canvas>` chart with hover crosshair tooltips.
  - Unit switching (`Mbps`, `MB/s`, `Kbps`), test profiles (`Quick`, `Standard`, `Deep`), Dark/Light theme, IP privacy mask, and `Enter` keyboard shortcut.
  - Local `localStorage` test history with CSV/JSON export and downloadable PNG result cards.
- **Zero-Dependency Windows Server** (`server.ps1`, `start.bat`)
  - Uses built-in Windows PowerShell + .NET `HttpListener` with multi-threaded inline C# — no Node.js or Python installation required.

## Quick Start (Local Windows)

1. Double-click `start.bat` (or run from PowerShell):
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\server.ps1 -OpenBrowser
   ```
2. Your browser will open at `http://localhost:8080/`.
3. Click **GO** (or press `Enter`) to run a full speed diagnostic.

## Deploy as a Public Website (Cloudflare Pages)

This repository includes `functions/api/` edge endpoints ready for **Cloudflare Pages**:
1. Connect `Adityachoudhary007/netpulse-speedtest` in **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Set **Framework preset** to `None`, leave **Build command** empty, and set **Build output directory** to `/`.
3. Click **Save and Deploy** — Cloudflare automatically deploys both the UI and `functions/api/` edge endpoints globally.
