/**
 * NetPulse Speed Measurement Engine
 * Supports three execution modes:
 *  - 'internet': Uses local server relay (/api/internet/*) when served by NetPulse Server,
 *                or direct CORS requests when available.
 *  - 'local':    Measures pure LAN / localhost throughput against /api/local/*.
 *  - 'demo':     Deterministic realistic simulation for offline UI preview.
 */

export const TEST_PROFILES = {
  quick: {
    id: 'quick',
    label: 'Quick',
    pingCount: 8,
    downloadDurationMs: 5000,
    uploadDurationMs: 5000,
    warmupMs: 1000,
    streams: 3,
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    pingCount: 12,
    downloadDurationMs: 9000,
    uploadDurationMs: 9000,
    warmupMs: 1500,
    streams: 4,
  },
  deep: {
    id: 'deep',
    label: 'Deep Diagnostic',
    pingCount: 20,
    downloadDurationMs: 14000,
    uploadDurationMs: 14000,
    warmupMs: 2000,
    streams: 6,
  },
};

export class SpeedEngine {
  constructor() {
    this.abortController = null;
    this.isRunning = false;
    this.serverAvailable = false;
    this.internetUpstreamAvailable = false;
    this.platform = 'static';
  }

  /**
   * Checks whether the NetPulse local server API is running on the same origin.
   */
  async detectEnvironment() {
    const isHttp = window.location.protocol === 'http:' || window.location.protocol === 'https:';
    if (!isHttp) {
      this.serverAvailable = false;
      this.internetUpstreamAvailable = false;
      return {
        serverAvailable: false,
        internetUpstreamAvailable: false,
        meta: this._getNavigatorMeta(),
      };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const res = await fetch('/api/health', { cache: 'no-store', signal: controller.signal });
      clearTimeout(timeout);
      if (res.ok) {
        const health = await res.json();
        this.serverAvailable = true;
        this.internetUpstreamAvailable = Boolean(health.internetReachable);
        this.platform = health.platform || 'local-server';
        const meta = await this.fetchNetworkMeta();
        return {
          serverAvailable: true,
          internetUpstreamAvailable: this.internetUpstreamAvailable,
          platform: this.platform,
          serverVersion: health.version || '1.0',
          meta,
        };
      }
    } catch {
      // Server endpoints not present (e.g., hosted on a static file server)
    }

    this.serverAvailable = false;
    const directMeta = await this.fetchDirectCorsMeta();
    return {
      serverAvailable: false,
      internetUpstreamAvailable: Boolean(directMeta),
      meta: directMeta || this._getNavigatorMeta(),
    };
  }

  _formatCloudflareMeta(data, sourceLabel) {
    const coloCode =
      typeof data.colo === 'object' && data.colo !== null
        ? data.colo.iata || data.colo.city || ''
        : data.colo || '';
    return {
      ...this._getNavigatorMeta(),
      ip: data.clientIp || data.ip || 'Unavailable',
      isp: data.asOrganization || data.isp || 'Detected Network',
      city: data.city || '',
      country: data.country || '',
      colo: coloCode,
      asn: data.asn ? `AS${data.asn}` : '',
      source: sourceLabel,
    };
  }

  async fetchNetworkMeta() {
    let localConn = null;
    const isLocalClient =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '::1';

    if (this.serverAvailable && this.platform !== 'cloudflare-pages') {
      try {
        const cRes = await fetch('/api/network/connection', { cache: 'no-store' });
        if (cRes.ok) {
          localConn = await cRes.json();
          if (!isLocalClient) {
            // Do not attribute the server's Wi-Fi name/type to a remote LAN client, keep only its client deviceIp
            localConn = { deviceIp: localConn.deviceIp || '' };
          }
        }
      } catch {
        // Ignore local adapter probe errors
      }
    }

    let baseMeta = null;
    if (this.serverAvailable) {
      try {
        const res = await fetch('/api/internet/meta', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && !data.error) {
            baseMeta = this._formatCloudflareMeta(data, 'Cloudflare Edge');
          }
        }
      } catch {
        // Fallback below
      }
    }

    if (!baseMeta) {
      baseMeta = (await this.fetchDirectCorsMeta()) || this._getNavigatorMeta();
    }

    return this._mergeLocalConnectionMeta(baseMeta, localConn);
  }

  _mergeLocalConnectionMeta(meta, localConn) {
    const merged = { ...meta };
    if (localConn) {
      if (localConn.deviceIp) {
        merged.deviceIp = localConn.deviceIp;
      }
      if (localConn.connectionType && localConn.connectionType !== 'unknown') {
        merged.connectionType = localConn.connectionType;
        merged.wifiName = localConn.wifiName || '';
        merged.signal = localConn.signal || '';
        merged.adapterName = localConn.adapterName || '';
        merged.adapterDesc = localConn.adapterDesc || '';
      }
    }
    return merged;
  }

  async fetchDirectCorsMeta() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch('https://speed.cloudflare.com/meta', {
        cache: 'no-store',
        mode: 'cors',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        this.internetUpstreamAvailable = true;
        return this._formatCloudflareMeta(data, 'Cloudflare Direct');
      }
    } catch {
      // CORS or offline
    }
    return null;
  }

  _getNavigatorMeta() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    let connectionType = 'unknown';
    if (conn?.type === 'cellular') connectionType = 'mobile';
    else if (conn?.type === 'wifi') connectionType = 'wifi';
    else if (conn?.type === 'ethernet') connectionType = 'ethernet';

    return {
      ip: 'Local Client',
      isp: conn?.effectiveType ? `Browser (${conn.effectiveType.toUpperCase()})` : 'Local Network',
      city: '',
      country: '',
      colo: '',
      asn: '',
      connectionType,
      wifiName: '',
      signal: '',
      adapterName: '',
      effectiveType: conn?.effectiveType || null,
      downlinkHint: conn?.downlink || null,
      rttHint: conn?.rtt || null,
      source: 'Browser Telemetry',
    };
  }

  abort() {
    if (this.abortController) {
      this.abortController.abort();
    }
    this.isRunning = false;
  }

  /**
   * Executes the full test suite: Ping/Jitter -> Download (+Loaded Ping) -> Upload (+Loaded Ping)
   */
  async runFullTest({ mode = 'internet', profileId = 'standard', onProgress, onPhaseChange, onSample }) {
    if (this.isRunning) {
      throw new Error('A speed test is already in progress.');
    }

    const profile = TEST_PROFILES[profileId] || TEST_PROFILES.standard;
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    this.isRunning = true;

    const result = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      mode,
      profile: profile.id,
      ping: null,
      pingMin: null,
      pingMax: null,
      jitter: null,
      packetLoss: 0,
      downloadMbps: 0,
      downloadPeakMbps: 0,
      downloadLoadedPing: null,
      downloadBytes: 0,
      uploadMbps: 0,
      uploadPeakMbps: 0,
      uploadLoadedPing: null,
      uploadBytes: 0,
      bufferbloatGrade: 'A',
      stabilityScore: 100,
    };

    try {
      if (mode === 'demo') {
        return await this._runDemoSuite({ profile, signal, result, onProgress, onPhaseChange, onSample });
      }

      // 1. LATENCY & JITTER PHASE
      onPhaseChange?.('ping', { step: 1, totalSteps: 3, label: 'Measuring Latency & Jitter' });
      const latencyStats = await this._measureLatency({
        mode,
        count: profile.pingCount,
        signal,
        onSample: (sample) => {
          onProgress?.({ phase: 'ping', ...sample });
        },
      });
      result.ping = latencyStats.median;
      result.pingMin = latencyStats.min;
      result.pingMax = latencyStats.max;
      result.jitter = latencyStats.jitter;
      result.packetLoss = latencyStats.packetLoss;

      this._throwIfAborted(signal);

      // 2. DOWNLOAD PHASE (+ Loaded Ping)
      onPhaseChange?.('download', { step: 2, totalSteps: 3, label: 'Testing Download Bandwidth' });
      const dlStats = await this._measureDownload({
        mode,
        profile,
        signal,
        onProgress: (data) => onProgress?.({ phase: 'download', ...data }),
        onSample: (pt) => onSample?.({ phase: 'download', ...pt }),
      });
      result.downloadMbps = dlStats.averageMbps;
      result.downloadPeakMbps = dlStats.peakMbps;
      result.downloadBytes = dlStats.totalBytes;
      result.downloadLoadedPing = dlStats.loadedPing;

      this._throwIfAborted(signal);

      // Brief cool-down so TCP buffers drain before upload
      await this._sleep(350, signal);

      // 3. UPLOAD PHASE (+ Loaded Ping)
      onPhaseChange?.('upload', { step: 3, totalSteps: 3, label: 'Testing Upload Bandwidth' });
      const ulStats = await this._measureUpload({
        mode,
        profile,
        signal,
        onProgress: (data) => onProgress?.({ phase: 'upload', ...data }),
        onSample: (pt) => onSample?.({ phase: 'upload', ...pt }),
      });
      result.uploadMbps = ulStats.averageMbps;
      result.uploadPeakMbps = ulStats.peakMbps;
      result.uploadBytes = ulStats.totalBytes;
      result.uploadLoadedPing = ulStats.loadedPing;

      // Compute Bufferbloat Grade & Stability Score
      result.bufferbloatGrade = this._computeBufferbloatGrade(
        result.ping,
        result.downloadLoadedPing,
        result.uploadLoadedPing
      );
      result.stabilityScore = this._computeStabilityScore(
        dlStats.samples,
        ulStats.samples,
        result.jitter,
        result.packetLoss
      );

      onPhaseChange?.('complete', { step: 3, totalSteps: 3, label: 'Analysis Complete' });
      return result;
    } finally {
      this.isRunning = false;
      this.abortController = null;
    }
  }

  async _measureLatency({ mode, count, signal, onSample }) {
    const samples = [];
    let failures = 0;

    for (let i = 0; i < count; i++) {
      this._throwIfAborted(signal);
      try {
        const rtt = await this._singlePingProbe(mode, signal);
        // Discard first probe from stats if we have >= 4 probes (DNS/TLS warmup)
        if (i === 0 && count >= 4) {
          onSample?.({
            index: i + 1,
            total: count,
            currentPing: rtt,
            avgPing: rtt,
            jitter: 0,
            warmup: true,
          });
        } else {
          samples.push(rtt);
          const stats = this._summarizePings(samples);
          onSample?.({
            index: i + 1,
            total: count,
            currentPing: rtt,
            avgPing: stats.median,
            jitter: stats.jitter,
            warmup: false,
          });
        }
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        failures++;
      }
      await this._sleep(90, signal);
    }

    if (samples.length === 0) {
      throw new Error('All latency probes failed. Check network or switch to Local/Demo mode.');
    }

    const summary = this._summarizePings(samples);
    const totalAttempted = Math.max(1, count - (count >= 4 ? 1 : 0));
    return {
      ...summary,
      packetLoss: Number(((failures / totalAttempted) * 100).toFixed(1)),
    };
  }

  async _singlePingProbe(mode, signal) {
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    if (mode === 'local') {
      const t0 = performance.now();
      const res = await fetch(`/api/local/ping?t=${nonce}`, { cache: 'no-store', signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await res.text();
      return Number((performance.now() - t0).toFixed(2));
    }

    if (this.serverAvailable) {
      const t0 = performance.now();
      const res = await fetch(`/api/internet/ping?t=${nonce}`, { cache: 'no-store', signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (typeof data.rttMs === 'number' && data.rttMs > 0) {
        return Number(data.rttMs.toFixed(2));
      }
      if (data.edge) {
        return Number((performance.now() - t0).toFixed(2));
      }
      throw new Error(data.error || 'Upstream ping unavailable');
    }

    // Fallback: Direct CORS ping
    const t0 = performance.now();
    const res = await fetch(`https://speed.cloudflare.com/__down?bytes=0&t=${nonce}`, {
      cache: 'no-store',
      mode: 'cors',
      signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.arrayBuffer();
    return Number((performance.now() - t0).toFixed(2));
  }

  async _measureDownload({ mode, profile, signal, onProgress, onSample }) {
    const { downloadDurationMs, warmupMs, streams } = profile;
    const chunkBytes = mode === 'local' ? 32 * 1024 * 1024 : 25 * 1024 * 1024;
    const startTime = performance.now();
    const endTime = startTime + downloadDurationMs;

    let totalBytes = 0;
    let steadyStartTime = null;
    let steadyStartBytes = 0;
    let peakMbps = 0;
    const windowPoints = []; // { time, bytes }
    const speedSamples = [];
    const loadedPings = [];

    const streamController = new AbortController();
    const onOuterAbort = () => streamController.abort();
    signal.addEventListener('abort', onOuterAbort, { once: true });

    // Background loaded-latency probe loop
    const loadedPingTask = (async () => {
      while (!streamController.signal.aborted && performance.now() < endTime) {
        await this._sleep(650, streamController.signal).catch(() => {});
        if (streamController.signal.aborted) break;
        try {
          const rtt = await this._singlePingProbe(mode, streamController.signal);
          loadedPings.push(rtt);
        } catch {
          // Ignore individual probe timeouts under heavy load
        }
      }
    })();

    let lastWorkerError = null;

    // Worker stream reader
    const runStream = async (streamIndex) => {
      while (!streamController.signal.aborted && performance.now() < endTime) {
        const nonce = `${Date.now()}-${streamIndex}-${Math.random().toString(36).slice(2, 6)}`;
        const url =
          mode === 'local'
            ? `/api/local/download?bytes=${chunkBytes}&t=${nonce}`
            : this.serverAvailable
              ? `/api/internet/download?bytes=${chunkBytes}&t=${nonce}`
              : `https://speed.cloudflare.com/__down?bytes=${chunkBytes}&t=${nonce}`;

        try {
          const res = await fetch(url, { cache: 'no-store', signal: streamController.signal });
          if (!res.ok || !res.body) {
            throw new Error(`Download HTTP ${res.status}`);
          }
          const reader = res.body.getReader();
          while (!streamController.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              totalBytes += value.byteLength;
            }
            if (performance.now() >= endTime) {
              await reader.cancel().catch(() => {});
              break;
            }
          }
        } catch (err) {
          if (streamController.signal.aborted) break;
          lastWorkerError = err;
          throw err;
        }
      }
    };

    // Sampling ticker every 100ms
    const sampler = setInterval(() => {
      const now = performance.now();
      const elapsed = now - startTime;
      windowPoints.push({ time: now, bytes: totalBytes });

      // Keep 550ms rolling window for responsive live gauge
      while (windowPoints.length > 2 && now - windowPoints[0].time > 550) {
        windowPoints.shift();
      }

      let instantMbps = 0;
      if (windowPoints.length >= 2) {
        const dt = (now - windowPoints[0].time) / 1000;
        const db = totalBytes - windowPoints[0].bytes;
        if (dt > 0.05) {
          instantMbps = (db * 8) / (dt * 1_000_000);
        }
      }

      if (elapsed >= warmupMs) {
        if (steadyStartTime === null) {
          steadyStartTime = now;
          steadyStartBytes = totalBytes;
        }
        if (instantMbps > 0) {
          speedSamples.push(instantMbps);
          if (instantMbps > peakMbps) peakMbps = instantMbps;
        }
      }

      const steadyDt = steadyStartTime ? Math.max(0.1, (now - steadyStartTime) / 1000) : Math.max(0.1, elapsed / 1000);
      const steadyDb = steadyStartTime ? totalBytes - steadyStartBytes : totalBytes;
      const avgMbps = (steadyDb * 8) / (steadyDt * 1_000_000);
      const progressPct = Math.min(100, (elapsed / downloadDurationMs) * 100);
      const latestLoadedPing = loadedPings.length ? loadedPings[loadedPings.length - 1] : null;

      onProgress?.({
        instantMbps,
        averageMbps: avgMbps,
        peakMbps,
        totalBytes,
        progressPct,
        elapsedMs: elapsed,
        loadedPing: latestLoadedPing,
      });

      onSample?.({
        elapsedSec: Number((elapsed / 1000).toFixed(2)),
        mbps: Number(instantMbps.toFixed(2)),
        loadedPing: latestLoadedPing,
      });

      if (now >= endTime) {
        streamController.abort();
      }
    }, 100);

    try {
      const workers = Array.from({ length: streams }, (_, idx) => runStream(idx));
      const timeoutHandle = setTimeout(() => streamController.abort(), downloadDurationMs + 250);
      await Promise.allSettled(workers);
      clearTimeout(timeoutHandle);
      await loadedPingTask;
    } finally {
      clearInterval(sampler);
      signal.removeEventListener('abort', onOuterAbort);
    }

    this._throwIfAborted(signal);

    if (totalBytes === 0) {
      throw lastWorkerError || new Error('Download test transferred 0 bytes. Check internet connection or test mode.');
    }

    const totalSteadySec = steadyStartTime
      ? Math.max(0.25, (performance.now() - steadyStartTime) / 1000)
      : Math.max(0.25, (performance.now() - startTime) / 1000);
    const totalSteadyBytes = steadyStartTime ? totalBytes - steadyStartBytes : totalBytes;
    const averageMbps = Number(((totalSteadyBytes * 8) / (totalSteadySec * 1_000_000)).toFixed(2));

    return {
      averageMbps,
      peakMbps: Number(Math.max(peakMbps, averageMbps).toFixed(2)),
      totalBytes,
      loadedPing: loadedPings.length ? Number(this._median(loadedPings).toFixed(1)) : null,
      samples: speedSamples,
    };
  }

  async _measureUpload({ mode, profile, signal, onProgress, onSample }) {
    const { uploadDurationMs, warmupMs, streams } = profile;
    const uploadStreams = Math.max(2, Math.min(streams, 3));
    const chunkSize = mode === 'local' ? 8 * 1024 * 1024 : 4 * 1024 * 1024;
    const payload = this._createRandomPayload(chunkSize);

    const startTime = performance.now();
    const endTime = startTime + uploadDurationMs;

    const streamLoadedBytes = new Array(uploadStreams).fill(0);
    let completedBytes = 0;
    let steadyStartTime = null;
    let steadyStartBytes = 0;
    let peakMbps = 0;
    const windowPoints = [];
    const speedSamples = [];
    const loadedPings = [];
    const activeXhrs = new Set();

    const uploadController = new AbortController();
    const onOuterAbort = () => {
      uploadController.abort();
      for (const xhr of activeXhrs) {
        try { xhr.abort(); } catch {}
      }
    };
    signal.addEventListener('abort', onOuterAbort, { once: true });

    const getTotalUploaded = () =>
      completedBytes + streamLoadedBytes.reduce((sum, n) => sum + n, 0);

    // Loaded latency during upload
    const loadedPingTask = (async () => {
      while (!uploadController.signal.aborted && performance.now() < endTime) {
        await this._sleep(700, uploadController.signal).catch(() => {});
        if (uploadController.signal.aborted) break;
        try {
          const rtt = await this._singlePingProbe(mode, uploadController.signal);
          loadedPings.push(rtt);
        } catch {
          // Ignore timeout
        }
      }
    })();

    let lastUploadError = null;

    const sendSingleChunk = (streamIdx) =>
      new Promise((resolve, reject) => {
        if (uploadController.signal.aborted || performance.now() >= endTime) {
          resolve();
          return;
        }
        const nonce = `${Date.now()}-${streamIdx}-${Math.random().toString(36).slice(2, 6)}`;
        const url =
          mode === 'local'
            ? `/api/local/upload?t=${nonce}`
            : this.serverAvailable
              ? `/api/internet/upload?t=${nonce}`
              : `https://speed.cloudflare.com/__up?t=${nonce}`;

        const xhr = new XMLHttpRequest();
        activeXhrs.add(xhr);
        xhr.open('POST', url, true);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            streamLoadedBytes[streamIdx] = evt.loaded;
          }
          if (performance.now() >= endTime) {
            try { xhr.abort(); } catch {}
          }
        };

        xhr.onload = () => {
          activeXhrs.delete(xhr);
          if (xhr.status >= 200 && xhr.status < 300) {
            completedBytes += chunkSize;
            streamLoadedBytes[streamIdx] = 0;
            resolve();
          } else {
            streamLoadedBytes[streamIdx] = 0;
            const err = new Error(`Upload HTTP ${xhr.status}`);
            lastUploadError = err;
            reject(err);
          }
        };

        xhr.onerror = () => {
          activeXhrs.delete(xhr);
          streamLoadedBytes[streamIdx] = 0;
          const err = new Error('Upload network error');
          lastUploadError = err;
          reject(err);
        };

        xhr.onabort = () => {
          activeXhrs.delete(xhr);
          completedBytes += streamLoadedBytes[streamIdx];
          streamLoadedBytes[streamIdx] = 0;
          resolve();
        };

        xhr.send(payload);
      });

    const runUploadWorker = async (streamIdx) => {
      while (!uploadController.signal.aborted && performance.now() < endTime) {
        await sendSingleChunk(streamIdx);
      }
    };

    const sampler = setInterval(() => {
      const now = performance.now();
      const elapsed = now - startTime;
      const totalBytes = getTotalUploaded();
      windowPoints.push({ time: now, bytes: totalBytes });

      while (windowPoints.length > 2 && now - windowPoints[0].time > 600) {
        windowPoints.shift();
      }

      let instantMbps = 0;
      if (windowPoints.length >= 2) {
        const dt = (now - windowPoints[0].time) / 1000;
        const db = totalBytes - windowPoints[0].bytes;
        if (dt > 0.05) {
          instantMbps = (db * 8) / (dt * 1_000_000);
        }
      }

      if (elapsed >= warmupMs) {
        if (steadyStartTime === null) {
          steadyStartTime = now;
          steadyStartBytes = totalBytes;
        }
        if (instantMbps > 0) {
          speedSamples.push(instantMbps);
          if (instantMbps > peakMbps) peakMbps = instantMbps;
        }
      }

      const steadyDt = steadyStartTime ? Math.max(0.1, (now - steadyStartTime) / 1000) : Math.max(0.1, elapsed / 1000);
      const steadyDb = steadyStartTime ? totalBytes - steadyStartBytes : totalBytes;
      const avgMbps = (steadyDb * 8) / (steadyDt * 1_000_000);
      const progressPct = Math.min(100, (elapsed / uploadDurationMs) * 100);
      const latestLoadedPing = loadedPings.length ? loadedPings[loadedPings.length - 1] : null;

      onProgress?.({
        instantMbps,
        averageMbps: avgMbps,
        peakMbps,
        totalBytes,
        progressPct,
        elapsedMs: elapsed,
        loadedPing: latestLoadedPing,
      });

      onSample?.({
        elapsedSec: Number((elapsed / 1000).toFixed(2)),
        mbps: Number(instantMbps.toFixed(2)),
        loadedPing: latestLoadedPing,
      });

      if (now >= endTime) {
        uploadController.abort();
        for (const xhr of activeXhrs) {
          try { xhr.abort(); } catch {}
        }
      }
    }, 100);

    try {
      const timeoutHandle = setTimeout(() => {
        uploadController.abort();
        for (const xhr of activeXhrs) {
          try { xhr.abort(); } catch {}
        }
      }, uploadDurationMs + 250);

      const workers = Array.from({ length: uploadStreams }, (_, idx) => runUploadWorker(idx));
      await Promise.allSettled(workers);
      clearTimeout(timeoutHandle);
      await loadedPingTask;
    } finally {
      clearInterval(sampler);
      signal.removeEventListener('abort', onOuterAbort);
    }

    this._throwIfAborted(signal);

    const totalBytes = getTotalUploaded();
    if (totalBytes === 0) {
      throw lastUploadError || new Error('Upload test transferred 0 bytes. Check internet connection or test mode.');
    }

    const totalSteadySec = steadyStartTime
      ? Math.max(0.25, (performance.now() - steadyStartTime) / 1000)
      : Math.max(0.25, (performance.now() - startTime) / 1000);
    const totalSteadyBytes = steadyStartTime ? totalBytes - steadyStartBytes : totalBytes;
    const averageMbps = Number(((totalSteadyBytes * 8) / (totalSteadySec * 1_000_000)).toFixed(2));

    return {
      averageMbps,
      peakMbps: Number(Math.max(peakMbps, averageMbps).toFixed(2)),
      totalBytes,
      loadedPing: loadedPings.length ? Number(this._median(loadedPings).toFixed(1)) : null,
      samples: speedSamples,
    };
  }

  /**
   * Realistic simulation mode for offline UI demos.
   */
  async _runDemoSuite({ profile, signal, result, onProgress, onPhaseChange, onSample }) {
    // 1. Simulated Ping
    onPhaseChange?.('ping', { step: 1, totalSteps: 3, label: 'Demo: Measuring Latency & Jitter' });
    const pings = [];
    for (let i = 0; i < profile.pingCount; i++) {
      this._throwIfAborted(signal);
      const rtt = Number((13.5 + (Math.random() - 0.5) * 4.2).toFixed(2));
      pings.push(rtt);
      const summary = this._summarizePings(pings);
      onProgress?.({
        phase: 'ping',
        index: i + 1,
        total: profile.pingCount,
        currentPing: rtt,
        avgPing: summary.median,
        jitter: summary.jitter,
      });
      await this._sleep(110, signal);
    }
    const pingSummary = this._summarizePings(pings);
    result.ping = pingSummary.median;
    result.pingMin = pingSummary.min;
    result.pingMax = pingSummary.max;
    result.jitter = pingSummary.jitter;

    // 2. Simulated Download
    onPhaseChange?.('download', { step: 2, totalSteps: 3, label: 'Demo: Testing Download Bandwidth' });
    const dlTarget = 285 + Math.random() * 45;
    const dlSteps = Math.max(25, Math.round(profile.downloadDurationMs / 100));
    const dlSamples = [];
    let dlBytes = 0;
    for (let i = 1; i <= dlSteps; i++) {
      this._throwIfAborted(signal);
      const progress = i / dlSteps;
      const ramp = 1 - Math.exp(-progress * 5.2);
      const wave = Math.sin(i * 0.45) * 14 + (Math.random() - 0.5) * 18;
      const instant = Math.max(12, dlTarget * ramp + wave);
      dlSamples.push(instant);
      dlBytes += (instant * 1_000_000 * 0.1) / 8;
      const avg = dlSamples.reduce((a, b) => a + b, 0) / dlSamples.length;
      const loadedPing = Number((pingSummary.median + 6 + Math.random() * 5).toFixed(1));
      onProgress?.({
        phase: 'download',
        instantMbps: instant,
        averageMbps: avg,
        peakMbps: Math.max(...dlSamples),
        totalBytes: dlBytes,
        progressPct: progress * 100,
        loadedPing,
      });
      onSample?.({
        phase: 'download',
        elapsedSec: Number((i * 0.1).toFixed(2)),
        mbps: Number(instant.toFixed(2)),
        loadedPing,
      });
      await this._sleep(95, signal);
    }
    result.downloadMbps = Number((dlSamples.reduce((a, b) => a + b, 0) / dlSamples.length).toFixed(2));
    result.downloadPeakMbps = Number(Math.max(...dlSamples).toFixed(2));
    result.downloadBytes = Math.round(dlBytes);
    result.downloadLoadedPing = Number((pingSummary.median + 7.4).toFixed(1));

    await this._sleep(300, signal);

    // 3. Simulated Upload
    onPhaseChange?.('upload', { step: 3, totalSteps: 3, label: 'Demo: Testing Upload Bandwidth' });
    const ulTarget = 118 + Math.random() * 24;
    const ulSteps = Math.max(25, Math.round(profile.uploadDurationMs / 100));
    const ulSamples = [];
    let ulBytes = 0;
    for (let i = 1; i <= ulSteps; i++) {
      this._throwIfAborted(signal);
      const progress = i / ulSteps;
      const ramp = 1 - Math.exp(-progress * 4.8);
      const wave = Math.cos(i * 0.4) * 7 + (Math.random() - 0.5) * 10;
      const instant = Math.max(8, ulTarget * ramp + wave);
      ulSamples.push(instant);
      ulBytes += (instant * 1_000_000 * 0.1) / 8;
      const avg = ulSamples.reduce((a, b) => a + b, 0) / ulSamples.length;
      const loadedPing = Number((pingSummary.median + 11 + Math.random() * 6).toFixed(1));
      onProgress?.({
        phase: 'upload',
        instantMbps: instant,
        averageMbps: avg,
        peakMbps: Math.max(...ulSamples),
        totalBytes: ulBytes,
        progressPct: progress * 100,
        loadedPing,
      });
      onSample?.({
        phase: 'upload',
        elapsedSec: Number((i * 0.1).toFixed(2)),
        mbps: Number(instant.toFixed(2)),
        loadedPing,
      });
      await this._sleep(95, signal);
    }
    result.uploadMbps = Number((ulSamples.reduce((a, b) => a + b, 0) / ulSamples.length).toFixed(2));
    result.uploadPeakMbps = Number(Math.max(...ulSamples).toFixed(2));
    result.uploadBytes = Math.round(ulBytes);
    result.uploadLoadedPing = Number((pingSummary.median + 12.8).toFixed(1));

    result.bufferbloatGrade = this._computeBufferbloatGrade(
      result.ping,
      result.downloadLoadedPing,
      result.uploadLoadedPing
    );
    result.stabilityScore = 96;
    onPhaseChange?.('complete', { step: 3, totalSteps: 3, label: 'Demo Analysis Complete' });
    return result;
  }

  _createRandomPayload(byteLength) {
    const buffer = new Uint8Array(byteLength);
    // crypto.getRandomValues has a 65,536 byte per-call limit; tile pseudorandom blocks
    const block = new Uint8Array(65536);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(block);
    } else {
      for (let i = 0; i < block.length; i++) block[i] = (i * 131 + 17) & 0xff;
    }
    for (let offset = 0; offset < byteLength; offset += block.length) {
      const sliceLen = Math.min(block.length, byteLength - offset);
      buffer.set(block.subarray(0, sliceLen), offset);
    }
    return buffer;
  }

  _summarizePings(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const median = this._median(sorted);
    let diffSum = 0;
    for (let i = 1; i < values.length; i++) {
      diffSum += Math.abs(values[i] - values[i - 1]);
    }
    const jitter = values.length > 1 ? Number((diffSum / (values.length - 1)).toFixed(2)) : 0;
    return {
      min: Number(min.toFixed(1)),
      max: Number(max.toFixed(1)),
      median: Number(median.toFixed(1)),
      jitter: Number(jitter.toFixed(1)),
    };
  }

  _median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 !== 0 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  _computeBufferbloatGrade(idlePing, dlPing, ulPing) {
    const maxLoaded = Math.max(dlPing || idlePing || 0, ulPing || idlePing || 0);
    const delta = Math.max(0, maxLoaded - (idlePing || 0));
    if (delta < 5) return 'A+';
    if (delta < 20) return 'A';
    if (delta < 50) return 'B';
    if (delta < 120) return 'C';
    if (delta < 250) return 'D';
    return 'F';
  }

  _computeStabilityScore(dlSamples, ulSamples, jitter, packetLoss) {
    const cv = (samples) => {
      if (!samples || samples.length < 4) return 0.08;
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
      if (mean <= 0) return 0.2;
      const variance = samples.reduce((sum, x) => sum + (x - mean) ** 2, 0) / samples.length;
      return Math.sqrt(variance) / mean;
    };
    const instability = (cv(dlSamples) + cv(ulSamples)) * 28;
    const jitterPenalty = Math.min(20, (jitter || 0) * 0.6);
    const lossPenalty = (packetLoss || 0) * 4;
    return Math.max(35, Math.min(100, Math.round(100 - instability - jitterPenalty - lossPenalty)));
  }

  _throwIfAborted(signal) {
    if (signal?.aborted) {
      const err = new DOMException('Test aborted by user', 'AbortError');
      throw err;
    }
  }

  _sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}
