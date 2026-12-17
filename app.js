import { SpeedEngine } from './speed-engine.js';
import { LiveThroughputChart, renderShareCardCanvas } from './charts.js';

const STORAGE_HISTORY_KEY = 'netpulse_history_v1';
const STORAGE_THEME_KEY = 'netpulse_theme_v1';

const UNITS = {
  mbps: { id: 'mbps', label: 'Mbps', factor: 1, decimals: 1 },
  mbs: { id: 'mbs', label: 'MB/s', factor: 0.125, decimals: 2 },
  kbps: { id: 'kbps', label: 'Kbps', factor: 1000, decimals: 0 },
};

// Non-linear scale anchors (in Mbps) across the 270-degree arc
const SCALE_ANCHORS = [0, 10, 25, 50, 100, 250, 500, 1000];
const ARC_LENGTH = 631.46; // 0.75 * 2 * PI * 134
const TOTAL_CIRCUMFERENCE = 841.95;

class NetPulseApp {
  constructor() {
    this.engine = new SpeedEngine();
    this.mode = 'internet';
    this.profile = 'standard';
    this.unit = UNITS.mbps;
    this.meta = null;
    this.showIp = false;
    this.lastResult = null;
    this.history = this._loadHistory();

    // Smooth gauge animation state
    this.gaugeTargetRatio = 0;
    this.gaugeCurrentRatio = 0;
    this.gaugeRaf = null;

    this._cacheDom();
    this.chart = new LiveThroughputChart(this.dom.liveChartCanvas, this.dom.chartTooltip);

    this._initTheme();
    this._buildGaugeTicks();
    this._bindEvents();
    this._renderHistory();
    this._initEnvironment();
  }

  _cacheDom() {
    const $ = (id) => document.getElementById(id);
    this.dom = {
      body: document.body,
      envPill: $('envStatusPill'),
      envText: $('envStatusText'),
      metaConnectionLabel: $('metaConnectionLabel'),
      metaConnection: $('metaConnection'),
      metaIsp: $('metaIsp'),
      metaDeviceIp: $('metaDeviceIp'),
      metaIp: $('metaIp'),
      metaServer: $('metaServer'),
      metaSource: $('metaSource'),
      ipPrivacyBtn: $('ipPrivacyBtn'),
      themeToggleBtn: $('themeToggleBtn'),

      phaseBadge: $('phaseBadge'),
      phaseLabel: $('phaseLabel'),
      gaugeTicksGroup: $('gaugeTicksGroup'),
      gaugeProgressArc: $('gaugeProgressArc'),
      gaugeIndicator: $('gaugeIndicator'),

      startTestBtn: $('startTestBtn'),
      goBtnLabel: $('goBtnLabel'),
      goBtnSub: $('goBtnSub'),
      liveReadout: $('liveReadout'),
      liveSpeedValue: $('liveSpeedValue'),
      liveSpeedUnit: $('liveSpeedUnit'),
      liveSpeedSub: $('liveSpeedSub'),
      abortTestBtn: $('abortTestBtn'),

      phaseProgressBar: $('phaseProgressBar'),
      transferredInfo: $('transferredInfo'),
      loadedPingInfo: $('loadedPingInfo'),
      stepChips: Array.from(document.querySelectorAll('.step-chip')),

      tilePing: $('tilePing'),
      tileJitter: $('tileJitter'),
      tileDownload: $('tileDownload'),
      tileUpload: $('tileUpload'),
      valPing: $('valPing'),
      subPing: $('subPing'),
      valJitter: $('valJitter'),
      subJitter: $('subJitter'),
      valDownload: $('valDownload'),
      subDownload: $('subDownload'),
      valUpload: $('valUpload'),
      subUpload: $('subUpload'),

      valBufferbloat: $('valBufferbloat'),
      valDlLoadedPing: $('valDlLoadedPing'),
      valUlLoadedPing: $('valUlLoadedPing'),
      valStability: $('valStability'),

      liveChartCanvas: $('liveChartCanvas'),
      chartTooltip: $('chartTooltip'),

      retestBtn: $('retestBtn'),
      shareCardBtn: $('shareCardBtn'),
      copySummaryBtn: $('copySummaryBtn'),

      capStreamingBadge: $('capStreamingBadge'),
      capStreamingDesc: $('capStreamingDesc'),
      capGamingBadge: $('capGamingBadge'),
      capGamingDesc: $('capGamingDesc'),
      capCallsBadge: $('capCallsBadge'),
      capCallsDesc: $('capCallsDesc'),
      capCloudBadge: $('capCloudBadge'),
      capCloudDesc: $('capCloudDesc'),

      historySummary: $('historySummary'),
      historyTableBody: $('historyTableBody'),
      exportCsvBtn: $('exportCsvBtn'),
      exportJsonBtn: $('exportJsonBtn'),
      clearHistoryBtn: $('clearHistoryBtn'),

      shareModal: $('shareModal'),
      closeShareModalBtn: $('closeShareModalBtn'),
      shareCardCanvas: $('shareCardCanvas'),
      downloadCardPngBtn: $('downloadCardPngBtn'),
      copyModalSummaryBtn: $('copyModalSummaryBtn'),

      toast: $('toastEl'),
    };
  }

  _initTheme() {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    const theme = saved === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
  }

  _toggleTheme() {
    const curr = document.documentElement.getAttribute('data-theme');
    const next = curr === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_THEME_KEY, next);
    this.chart.draw();
  }

  /**
   * Builds crisp SVG tick marks and scale labels along the 270° gauge arc.
   */
  _buildGaugeTicks() {
    const ns = 'http://www.w3.org/2000/svg';
    const cx = 180;
    const cy = 178;
    const rOuter = 118;
    const rInner = 112;
    const rLabel = 96;
    const group = this.dom.gaugeTicksGroup;
    group.innerHTML = '';

    const totalTicks = (SCALE_ANCHORS.length - 1) * 4;
    for (let i = 0; i <= totalTicks; i++) {
      const ratio = i / totalTicks;
      const deg = 135 + ratio * 270;
      const rad = (deg * Math.PI) / 180;
      const isMajor = i % 4 === 0;

      const x1 = cx + Math.cos(rad) * (isMajor ? rInner - 3 : rInner);
      const y1 = cy + Math.sin(rad) * (isMajor ? rInner - 3 : rInner);
      const x2 = cx + Math.cos(rad) * rOuter;
      const y2 = cy + Math.sin(rad) * rOuter;

      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', x1.toFixed(1));
      line.setAttribute('y1', y1.toFixed(1));
      line.setAttribute('x2', x2.toFixed(1));
      line.setAttribute('y2', y2.toFixed(1));
      line.setAttribute('stroke', isMajor ? 'rgba(148,163,184,0.45)' : 'rgba(148,163,184,0.2)');
      line.setAttribute('stroke-width', isMajor ? '2' : '1.2');
      line.setAttribute('stroke-linecap', 'round');
      group.appendChild(line);

      if (isMajor) {
        const anchorIndex = i / 4;
        const val = SCALE_ANCHORS[anchorIndex];
        const lx = cx + Math.cos(rad) * rLabel;
        const ly = cy + Math.sin(rad) * rLabel;
        const text = document.createElementNS(ns, 'text');
        text.setAttribute('x', lx.toFixed(1));
        text.setAttribute('y', ly.toFixed(1));
        text.setAttribute('class', 'gauge-tick-label');
        text.textContent = val >= 1000 ? '1G' : String(val);
        group.appendChild(text);
      }
    }
  }

  _bindEvents() {
    this.dom.startTestBtn.addEventListener('click', () => this.startTest());
    this.dom.retestBtn.addEventListener('click', () => this.startTest());
    this.dom.abortTestBtn.addEventListener('click', () => this.abortTest());
    this.dom.themeToggleBtn.addEventListener('click', () => this._toggleTheme());

    this.dom.ipPrivacyBtn.addEventListener('click', () => {
      this.showIp = !this.showIp;
      this.dom.ipPrivacyBtn.textContent = this.showIp ? 'Hide' : 'Show';
      this._renderMeta();
    });

    // Mode buttons
    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.engine.isRunning) return;
        this.mode = btn.dataset.mode;
        this._setActiveButton('[data-mode]', btn);
        this._updateModeStatusLabel();
      });
    });

    // Profile buttons
    document.querySelectorAll('[data-profile]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.engine.isRunning) return;
        this.profile = btn.dataset.profile;
        this._setActiveButton('[data-profile]', btn);
      });
    });

    // Unit buttons
    document.querySelectorAll('[data-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.unit = UNITS[btn.dataset.unit] || UNITS.mbps;
        this._setActiveButton('[data-unit]', btn);
        this._applyUnitEverywhere();
      });
    });

    // Share & Export
    this.dom.shareCardBtn.addEventListener('click', () => this._openShareModal());
    this.dom.closeShareModalBtn.addEventListener('click', () => (this.dom.shareModal.hidden = true));
    this.dom.shareModal.addEventListener('click', (e) => {
      if (e.target === this.dom.shareModal) this.dom.shareModal.hidden = true;
    });
    this.dom.downloadCardPngBtn.addEventListener('click', () => this._downloadSharePng());
    this.dom.copySummaryBtn.addEventListener('click', () => this._copyTextSummary());
    this.dom.copyModalSummaryBtn.addEventListener('click', () => this._copyTextSummary());

    this.dom.exportCsvBtn.addEventListener('click', () => this._exportCsv());
    this.dom.exportJsonBtn.addEventListener('click', () => this._exportJson());
    this.dom.clearHistoryBtn.addEventListener('click', () => this._clearHistory());

    // Auto-refresh connection & ISP metadata when switching networks
    window.addEventListener('online', () => this.refreshNetworkMeta());
    const netConn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    netConn?.addEventListener?.('change', () => this.refreshNetworkMeta());

    // Keyboard shortcut: Enter to Start/Stop
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.code === 'NumpadEnter') && this.dom.shareModal.hidden) {
        const tag = document.activeElement?.tagName;
        if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        if (this.engine.isRunning) this.abortTest();
        else this.startTest();
      } else if (e.code === 'Escape' && !this.dom.shareModal.hidden) {
        this.dom.shareModal.hidden = true;
      }
    });
  }

  _setActiveButton(selector, activeBtn) {
    document.querySelectorAll(selector).forEach((b) => b.classList.remove('active'));
    activeBtn.classList.add('active');
  }

  async _initEnvironment() {
    const env = await this.engine.detectEnvironment();
    this.meta = env.meta;
    this._renderMeta();

    if (env.internetUpstreamAvailable) {
      this.mode = 'internet';
      this.dom.envPill.className = 'env-pill online';
      if (env.platform === 'cloudflare-pages') {
        this.dom.envText.textContent = 'Live Internet (Cloudflare Edge)';
        const lanBtn = document.querySelector('[data-mode="local"]');
        if (lanBtn) lanBtn.hidden = true;
      } else {
        this.dom.envText.textContent = env.serverAvailable
          ? 'Live Internet (Relay Active)'
          : 'Live Internet (Direct CORS)';
      }
    } else if (env.serverAvailable) {
      this.mode = 'local';
      this.dom.envPill.className = 'env-pill local';
      this.dom.envText.textContent = 'Local Server Ready (Offline)';
      const lanBtn = document.querySelector('[data-mode="local"]');
      if (lanBtn) this._setActiveButton('[data-mode]', lanBtn);
    } else {
      this.mode = 'demo';
      this.dom.envPill.className = 'env-pill';
      this.dom.envText.textContent = 'Demo Mode (No Server)';
      const demoBtn = document.querySelector('[data-mode="demo"]');
      if (demoBtn) this._setActiveButton('[data-mode]', demoBtn);
    }
  }

  _updateModeStatusLabel() {
    if (this.mode === 'internet') {
      this.dom.envPill.className = this.engine.internetUpstreamAvailable ? 'env-pill online' : 'env-pill';
      if (this.engine.platform === 'cloudflare-pages') {
        this.dom.envText.textContent = 'Live Internet (Cloudflare Edge)';
      } else {
        this.dom.envText.textContent = this.engine.serverAvailable
          ? 'Live Internet (Relay)'
          : 'Live Internet (Direct)';
      }
    } else if (this.mode === 'local') {
      this.dom.envPill.className = 'env-pill local';
      this.dom.envText.textContent = 'LAN / Localhost Mode';
    } else {
      this.dom.envPill.className = 'env-pill';
      this.dom.envText.textContent = 'Interactive Demo Mode';
    }
  }

  async refreshNetworkMeta() {
    try {
      this.meta = await this.engine.fetchNetworkMeta();
      this._renderMeta();
    } catch {
      // Ignore transient network switch errors
    }
  }

  _escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  _renderMeta() {
    const m = this.meta || {};
    const connType = m.connectionType || 'unknown';

    if (connType === 'wifi') {
      this.dom.metaConnectionLabel.textContent = 'Wi-Fi Network';
      const wifiLabel = m.wifiName
        ? `${this._escapeHtml(m.wifiName)}${m.signal ? ` (${this._escapeHtml(m.signal)})` : ''}`
        : 'Connected';
      this.dom.metaConnection.innerHTML = `<span class="conn-badge wifi">Wi-Fi</span><span class="conn-name-text" title="${this._escapeHtml(m.wifiName || 'Wi-Fi')}">${wifiLabel}</span>`;
    } else if (connType === 'mobile') {
      this.dom.metaConnectionLabel.textContent = 'Mobile Network';
      const cellDetail = m.effectiveType ? m.effectiveType.toUpperCase() : 'Cellular';
      this.dom.metaConnection.innerHTML = `<span class="conn-badge mobile">Mobile Data</span><span class="conn-name-text">${this._escapeHtml(cellDetail)}</span>`;
    } else if (connType === 'ethernet') {
      this.dom.metaConnectionLabel.textContent = 'Connection';
      this.dom.metaConnection.innerHTML = `<span class="conn-badge ethernet">Ethernet</span><span class="conn-name-text">Wired</span>`;
    } else {
      this.dom.metaConnectionLabel.textContent = 'Connection';
      this.dom.metaConnection.textContent = m.effectiveType ? `Network (${m.effectiveType.toUpperCase()})` : 'Active Link';
    }

    const ispLabel = m.isp ? `${m.isp}${m.asn ? ` (${m.asn})` : ''}` : 'Detected Network';
    this.dom.metaIsp.textContent = ispLabel;
    this.dom.metaIsp.title = ispLabel;

    const deviceIpFallback =
      this.engine.platform === 'cloudflare-pages' ? 'Private (Browser)' : 'Unavailable';
    this.dom.metaDeviceIp.textContent = m.deviceIp || deviceIpFallback;
    this.dom.metaDeviceIp.title = m.deviceIp || 'Local LAN IP is only visible when running locally on Windows';

    if (!m.ip || m.ip === 'Local Client') {
      this.dom.metaIp.textContent = m.ip || 'Local Client';
    } else {
      this.dom.metaIp.textContent = this.showIp ? m.ip : '•••.•••.•••.•••';
    }
    const location = [m.city, m.country].filter(Boolean).join(', ');
    this.dom.metaServer.textContent = m.colo
      ? `${m.colo}${location ? ` • ${location}` : ''}`
      : location || (this.mode === 'local' ? 'Localhost HTTP' : 'Auto Edge');
    this.dom.metaSource.textContent = m.source || 'Browser Telemetry';
  }

  async startTest() {
    if (this.engine.isRunning) return;
    this.refreshNetworkMeta();

    if (this.mode === 'local' && !this.engine.serverAvailable) {
      this.showToast('LAN mode requires running start.bat / server.ps1. Switching to Demo mode.');
      this.mode = 'demo';
      const demoBtn = document.querySelector('[data-mode="demo"]');
      if (demoBtn) this._setActiveButton('[data-mode]', demoBtn);
      this._updateModeStatusLabel();
    }

    this._resetRunUI();
    this.dom.startTestBtn.hidden = true;
    this.dom.liveReadout.hidden = false;
    this._setControlsDisabled(true);
    this._startGaugeLoop();

    try {
      const result = await this.engine.runFullTest({
        mode: this.mode,
        profileId: this.profile,
        onPhaseChange: (phase, info) => this._handlePhaseChange(phase, info),
        onProgress: (data) => this._handleProgress(data),
        onSample: (pt) => this.chart.addPoint(pt.phase, pt),
      });

      this.lastResult = result;
      this._renderFinalResult(result);
      this._saveResultToHistory(result);
      this.showToast('Speed test complete!');
    } catch (err) {
      if (err.name === 'AbortError') {
        this._setPhase('idle', 'Test Cancelled');
        this.showToast('Test cancelled.');
      } else {
        this._setPhase('idle', 'Test Failed');
        this.showToast(err.message || 'Speed test encountered an error.');
      }
      this.dom.liveReadout.hidden = true;
      this.dom.startTestBtn.hidden = false;
      this.dom.goBtnLabel.textContent = 'GO';
      this.dom.goBtnSub.textContent = 'Try Again';
      this._clearActiveTiles();
      this.gaugeTargetRatio = 0;
      this._startGaugeLoop();
    } finally {
      this._setControlsDisabled(false);
    }
  }

  abortTest() {
    this.engine.abort();
  }

  _clearActiveTiles() {
    this.dom.tilePing.classList.remove('active');
    this.dom.tileJitter.classList.remove('active');
    this.dom.tileDownload.classList.remove('active');
    this.dom.tileUpload.classList.remove('active');
  }

  _resetRunUI() {
    this.chart.reset();
    this._clearActiveTiles();
    this.dom.valPing.textContent = '--';
    this.dom.subPing.textContent = 'Min -- / Max --';
    this.dom.valJitter.textContent = '--';
    this.dom.subJitter.textContent = 'Packet Loss --%';
    this.dom.valDownload.textContent = '--';
    this.dom.subDownload.textContent = 'Peak --';
    this.dom.valUpload.textContent = '--';
    this.dom.subUpload.textContent = 'Peak --';
    this.dom.valBufferbloat.textContent = '--';
    this.dom.valDlLoadedPing.textContent = '-- ms';
    this.dom.valUlLoadedPing.textContent = '-- ms';
    this.dom.valStability.textContent = '--%';
    this.dom.phaseProgressBar.style.width = '0%';
    this.dom.transferredInfo.textContent = '0 MB transferred';
    this.dom.loadedPingInfo.textContent = 'Loaded Ping: -- ms';
    this.dom.shareCardBtn.disabled = true;
    this.dom.copySummaryBtn.disabled = true;
    this.dom.stepChips.forEach((c) => c.classList.remove('active', 'done'));
    this.gaugeTargetRatio = 0;
  }

  _setControlsDisabled(disabled) {
    document.querySelectorAll('[data-mode], [data-profile]').forEach((b) => {
      b.disabled = disabled;
    });
    this.dom.retestBtn.disabled = disabled;
  }

  _handlePhaseChange(phase, info) {
    this._setPhase(phase, info.label);

    this.dom.tilePing.classList.toggle('active', phase === 'ping');
    this.dom.tileJitter.classList.toggle('active', phase === 'ping');
    this.dom.tileDownload.classList.toggle('active', phase === 'download');
    this.dom.tileUpload.classList.toggle('active', phase === 'upload');

    const order = ['ping', 'download', 'upload'];
    const currIdx = order.indexOf(phase);
    this.dom.stepChips.forEach((chip) => {
      const idx = order.indexOf(chip.dataset.step);
      chip.classList.remove('active', 'done');
      if (phase === 'complete' || idx < currIdx) chip.classList.add('done');
      else if (idx === currIdx) chip.classList.add('active');
    });

    if (phase === 'ping') {
      this.dom.gaugeProgressArc.setAttribute('stroke', 'url(#gaugePingGrad)');
      this.dom.liveSpeedUnit.textContent = 'ms';
      this.dom.liveSpeedSub.textContent = 'Probing edge latency...';
      this.gaugeTargetRatio = 0.08;
    } else if (phase === 'download') {
      this.dom.gaugeProgressArc.setAttribute('stroke', 'url(#gaugeDownloadGrad)');
      this.dom.liveSpeedUnit.textContent = this.unit.label;
      this.dom.liveSpeedSub.textContent = 'Downloading multi-stream...';
    } else if (phase === 'upload') {
      this.dom.gaugeProgressArc.setAttribute('stroke', 'url(#gaugeUploadGrad)');
      this.dom.liveSpeedUnit.textContent = this.unit.label;
      this.dom.liveSpeedSub.textContent = 'Uploading multi-stream...';
      this.gaugeTargetRatio = 0;
    }
  }

  _setPhase(phase, label) {
    this.dom.body.setAttribute('data-phase', phase);
    this.dom.phaseLabel.textContent = label;
  }

  _handleProgress(data) {
    if (data.phase === 'ping') {
      this.dom.liveSpeedValue.textContent = data.currentPing.toFixed(1);
      this.dom.valPing.textContent = data.avgPing.toFixed(1);
      this.dom.valJitter.textContent = data.jitter.toFixed(1);
      const pct = (data.index / data.total) * 18;
      this.dom.phaseProgressBar.style.width = `${pct.toFixed(1)}%`;
      this.gaugeTargetRatio = Math.min(0.45, Math.max(0.05, 1 - data.currentPing / 180) * 0.35);
      return;
    }

    if (data.phase === 'download' || data.phase === 'upload') {
      const displaySpeed = this._formatSpeedNumber(data.instantMbps);
      this.dom.liveSpeedValue.textContent = displaySpeed;
      this.dom.liveSpeedUnit.textContent = this.unit.label;
      this.dom.liveSpeedSub.textContent = `Avg ${this._formatSpeedNumber(data.averageMbps)} ${this.unit.label}`;

      this.gaugeTargetRatio = this._mbpsToGaugeRatio(data.instantMbps);

      const mbTransferred = (data.totalBytes / (1024 * 1024)).toFixed(1);
      this.dom.transferredInfo.textContent = `${mbTransferred} MB transferred`;
      this.dom.loadedPingInfo.textContent =
        data.loadedPing !== null ? `Loaded Ping: ${data.loadedPing.toFixed(1)} ms` : 'Loaded Ping: probing...';

      if (data.phase === 'download') {
        this.dom.valDownload.textContent = this._formatSpeedNumber(data.averageMbps);
        this.dom.subDownload.textContent = `Peak ${this._formatSpeedNumber(data.peakMbps)} ${this.unit.label}`;
        this.dom.phaseProgressBar.style.width = `${(18 + data.progressPct * 0.41).toFixed(1)}%`;
      } else {
        this.dom.valUpload.textContent = this._formatSpeedNumber(data.averageMbps);
        this.dom.subUpload.textContent = `Peak ${this._formatSpeedNumber(data.peakMbps)} ${this.unit.label}`;
        this.dom.phaseProgressBar.style.width = `${(59 + data.progressPct * 0.41).toFixed(1)}%`;
      }
    }
  }

  _renderFinalResult(result) {
    this.dom.phaseProgressBar.style.width = '100%';
    this.dom.liveReadout.hidden = true;
    this.dom.startTestBtn.hidden = false;
    this.dom.goBtnLabel.textContent = 'AGAIN';
    this.dom.goBtnSub.textContent = `${this._formatSpeedNumber(result.downloadMbps)} ${this.unit.label}`;

    this.dom.gaugeProgressArc.setAttribute('stroke', 'url(#gaugeDownloadGrad)');
    this.gaugeTargetRatio = this._mbpsToGaugeRatio(result.downloadMbps);
    this.gaugeCurrentRatio = this.gaugeTargetRatio;
    this._renderGaugeAtRatio(this.gaugeCurrentRatio);
    this._clearActiveTiles();

    this.dom.valPing.textContent = result.ping.toFixed(1);
    this.dom.subPing.textContent = `${result.pingMin}–${result.pingMax} ms`;
    this.dom.valJitter.textContent = result.jitter.toFixed(1);
    this.dom.subJitter.textContent = `Packet Loss ${result.packetLoss}%`;

    this.dom.valDownload.textContent = this._formatSpeedNumber(result.downloadMbps);
    this.dom.subDownload.textContent = `Peak ${this._formatSpeedNumber(result.downloadPeakMbps)} ${this.unit.label}`;

    this.dom.valUpload.textContent = this._formatSpeedNumber(result.uploadMbps);
    this.dom.subUpload.textContent = `Peak ${this._formatSpeedNumber(result.uploadPeakMbps)} ${this.unit.label}`;

    this.dom.valBufferbloat.textContent = `Grade ${result.bufferbloatGrade}`;
    this.dom.valDlLoadedPing.textContent = result.downloadLoadedPing ? `${result.downloadLoadedPing} ms` : '-- ms';
    this.dom.valUlLoadedPing.textContent = result.uploadLoadedPing ? `${result.uploadLoadedPing} ms` : '-- ms';
    this.dom.valStability.textContent = `${result.stabilityScore}%`;

    this.dom.shareCardBtn.disabled = false;
    this.dom.copySummaryBtn.disabled = false;

    this._evaluateCapabilities(result);
  }

  _evaluateCapabilities(r) {
    // 1. 4K / 8K Streaming
    let stBadge = 'Fair', stCls = 'fair', stDesc = 'Suitable for 1080p HD streaming.';
    if (r.downloadMbps >= 100) {
      stBadge = '8K Ready';
      stCls = 'excellent';
      stDesc = `Supports multiple simultaneous 4K/8K HDR streams (${Math.floor(r.downloadMbps / 25)}x 4K streams).`;
    } else if (r.downloadMbps >= 25) {
      stBadge = '4K UHD';
      stCls = 'good';
      stDesc = 'Smooth 4K HDR streaming with quick buffer recovery.';
    } else if (r.downloadMbps < 8) {
      stBadge = 'Limited';
      stCls = 'poor';
      stDesc = 'May buffer on 1080p/4K streams during peak traffic.';
    }
    this._setCapability(this.dom.capStreamingBadge, this.dom.capStreamingDesc, stBadge, stCls, stDesc);

    // 2. Competitive Gaming
    const maxLoaded = Math.max(r.downloadLoadedPing || r.ping, r.uploadLoadedPing || r.ping);
    const bloatDelta = maxLoaded - r.ping;
    let gmBadge = 'Good', gmCls = 'good', gmDesc = '';
    if (r.ping <= 25 && r.jitter <= 8 && bloatDelta < 25 && r.packetLoss === 0) {
      gmBadge = 'Esports Ready';
      gmCls = 'excellent';
      gmDesc = `Low ${r.ping} ms ping and tight ${r.jitter} ms jitter keep hit-reg responsive.`;
    } else if (r.ping <= 55 && r.packetLoss <= 1) {
      gmBadge = 'Playable';
      gmCls = 'good';
      gmDesc = `Solid ${r.ping} ms latency; bufferbloat Grade ${r.bufferbloatGrade} under load.`;
    } else if (r.ping <= 95) {
      gmBadge = 'Moderate';
      gmCls = 'fair';
      gmDesc = 'Playable for casual sessions; spikes possible when others download.';
    } else {
      gmBadge = 'High Latency';
      gmCls = 'poor';
      gmDesc = 'High RTT or packet loss may cause noticeable lag.';
    }
    this._setCapability(this.dom.capGamingBadge, this.dom.capGamingDesc, gmBadge, gmCls, gmDesc);

    // 3. HD Video Calls
    let vcBadge = 'Good', vcCls = 'good', vcDesc = '';
    if (r.uploadMbps >= 20 && r.jitter <= 12) {
      vcBadge = 'Studio Crisp';
      vcCls = 'excellent';
      vcDesc = 'Plenty of upload headroom for 1080p screen-sharing & multi-party calls.';
    } else if (r.uploadMbps >= 5) {
      vcBadge = 'Reliable';
      vcCls = 'good';
      vcDesc = 'Clean Zoom/Meet/Teams calls with stable voice and video.';
    } else {
      vcBadge = 'Constrained';
      vcCls = 'fair';
      vcDesc = 'Consider disabling HD camera when sharing your screen.';
    }
    this._setCapability(this.dom.capCallsBadge, this.dom.capCallsDesc, vcBadge, vcCls, vcDesc);

    // 4. Cloud Backup / 10 GB Download estimate
    const secondsFor10GB = r.downloadMbps > 0 ? (10 * 1024 * 8) / r.downloadMbps : 0;
    const formattedDuration = this._formatDuration(secondsFor10GB);
    let clBadge = 'Fast', clCls = 'good';
    if (r.downloadMbps >= 250 && r.uploadMbps >= 100) {
      clBadge = 'Gigabit-Class';
      clCls = 'excellent';
    } else if (r.downloadMbps < 25) {
      clBadge = 'Standard';
      clCls = 'fair';
    }
    this._setCapability(
      this.dom.capCloudBadge,
      this.dom.capCloudDesc,
      clBadge,
      clCls,
      `A 10 GB file downloads in ~${formattedDuration} at ${this._formatSpeedNumber(r.downloadMbps)} ${this.unit.label}.`
    );
  }

  _setCapability(badgeEl, descEl, badgeText, cls, descText) {
    badgeEl.textContent = badgeText;
    badgeEl.className = `cap-badge ${cls}`;
    descEl.textContent = descText;
  }

  _formatDuration(sec) {
    if (!sec || !Number.isFinite(sec)) return '--';
    if (sec < 60) return `${Math.round(sec)}s`;
    const mins = Math.floor(sec / 60);
    const remSec = Math.round(sec % 60);
    if (mins < 60) return `${mins}m ${remSec}s`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }

  /**
   * Maps Mbps to [0..1] along the piecewise logarithmic scale anchors.
   */
  _mbpsToGaugeRatio(mbps) {
    const v = Math.max(0, mbps || 0);
    const segments = SCALE_ANCHORS.length - 1;
    if (v >= SCALE_ANCHORS[segments]) return 1;
    for (let i = 0; i < segments; i++) {
      const low = SCALE_ANCHORS[i];
      const high = SCALE_ANCHORS[i + 1];
      if (v <= high) {
        const localRatio = (v - low) / (high - low);
        return (i + localRatio) / segments;
      }
    }
    return 1;
  }

  _renderGaugeAtRatio(ratio) {
    const clamped = Math.max(0, Math.min(1, ratio));
    const dash = (clamped * ARC_LENGTH).toFixed(2);
    this.dom.gaugeProgressArc.setAttribute('stroke-dasharray', `${dash} ${TOTAL_CIRCUMFERENCE}`);

    const angle = -135 + clamped * 270;
    this.dom.gaugeIndicator.setAttribute('transform', `rotate(${angle.toFixed(2)} 180 178)`);
    this.dom.gaugeIndicator.setAttribute('opacity', clamped > 0.01 ? '1' : '0');
  }

  _startGaugeLoop() {
    if (this.gaugeRaf) return;
    const tick = () => {
      const diff = this.gaugeTargetRatio - this.gaugeCurrentRatio;
      const factor = this.engine.isRunning ? 0.18 : 0.35;
      this.gaugeCurrentRatio += diff * factor;

      this._renderGaugeAtRatio(this.gaugeCurrentRatio);

      if (this.engine.isRunning || Math.abs(diff) > 0.001) {
        this.gaugeRaf = requestAnimationFrame(tick);
      } else {
        this.gaugeRaf = null;
      }
    };
    this.gaugeRaf = requestAnimationFrame(tick);
  }

  _formatSpeedNumber(mbps) {
    const val = (mbps || 0) * this.unit.factor;
    if (val >= 100 && this.unit.id !== 'mbs') return Math.round(val).toString();
    return val.toFixed(this.unit.decimals);
  }

  _applyUnitEverywhere() {
    document.querySelectorAll('.unit-text').forEach((el) => {
      el.textContent = this.unit.label;
    });
    this.chart.setUnit(this.unit.factor, this.unit.label, this.unit.decimals);
    if (this.lastResult && !this.engine.isRunning) {
      this._renderFinalResult(this.lastResult);
    }
    this._renderHistory();
  }

  _loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  _saveResultToHistory(result) {
    this.history.unshift(result);
    if (this.history.length > 50) this.history = this.history.slice(0, 50);
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(this.history));
    } catch {
      // Ignore quota errors
    }
    this._renderHistory();
  }

  _renderHistory() {
    const hasData = this.history.length > 0;
    this.dom.exportCsvBtn.disabled = !hasData;
    this.dom.exportJsonBtn.disabled = !hasData;
    this.dom.clearHistoryBtn.disabled = !hasData;

    if (!hasData) {
      this.dom.historySummary.textContent = 'No tests recorded yet';
      this.dom.historyTableBody.innerHTML =
        '<tr class="empty-row"><td colspan="8">Run your first speed test to start building a local performance log.</td></tr>';
      return;
    }

    const bestDl = Math.max(...this.history.map((h) => h.downloadMbps || 0));
    const avgPing =
      this.history.reduce((sum, h) => sum + (h.ping || 0), 0) / this.history.length;
    const countLabel = `${this.history.length} ${this.history.length === 1 ? 'test' : 'tests'}`;
    this.dom.historySummary.textContent = `${countLabel} • Best DL: ${this._formatSpeedNumber(bestDl)} ${this.unit.label} • Avg Ping: ${avgPing.toFixed(1)} ms`;

    this.dom.historyTableBody.innerHTML = this.history
      .map((item) => {
        const dt = new Date(item.timestamp).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        return `
          <tr>
            <td class="mono">${dt}</td>
            <td><span class="mode-tag">${this._escapeHtml(item.mode || 'internet')}</span></td>
            <td class="mono">${item.ping ?? '--'} ms</td>
            <td class="mono">${item.jitter ?? '--'} ms</td>
            <td class="mono" style="color:var(--accent-dl);font-weight:700">${this._formatSpeedNumber(item.downloadMbps)} ${this.unit.label}</td>
            <td class="mono" style="color:var(--accent-ul);font-weight:700">${this._formatSpeedNumber(item.uploadMbps)} ${this.unit.label}</td>
            <td class="mono">${this._escapeHtml(item.bufferbloatGrade || 'A')}</td>
            <td class="mono">${item.stabilityScore ?? 95}%</td>
          </tr>
        `;
      })
      .join('');
  }

  _clearHistory() {
    this.history = [];
    localStorage.removeItem(STORAGE_HISTORY_KEY);
    this._renderHistory();
    this.showToast('History cleared.');
  }

  _openShareModal() {
    if (!this.lastResult) return;
    renderShareCardCanvas(this.dom.shareCardCanvas, this.lastResult, this.meta, this.unit);
    this.dom.shareModal.hidden = false;
  }

  _downloadSharePng() {
    const link = document.createElement('a');
    link.download = `netpulse-speedtest-${Date.now()}.png`;
    link.href = this.dom.shareCardCanvas.toDataURL('image/png');
    link.click();
    this.showToast('Diagnostic PNG card downloaded!');
  }

  async _copyTextSummary() {
    if (!this.lastResult) return;
    const r = this.lastResult;
    const text = [
      `NetPulse Speed Test (${new Date(r.timestamp).toLocaleString()})`,
      `Download: ${this._formatSpeedNumber(r.downloadMbps)} ${this.unit.label} (Peak ${this._formatSpeedNumber(r.downloadPeakMbps)})`,
      `Upload:   ${this._formatSpeedNumber(r.uploadMbps)} ${this.unit.label} (Peak ${this._formatSpeedNumber(r.uploadPeakMbps)})`,
      `Ping:     ${r.ping} ms | Jitter: ${r.jitter} ms | Packet Loss: ${r.packetLoss}%`,
      `Bufferbloat: Grade ${r.bufferbloatGrade} | Stability: ${r.stabilityScore}% | Mode: ${r.mode.toUpperCase()}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      this.showToast('Summary copied to clipboard!');
    } catch {
      this.showToast('Clipboard permission unavailable.');
    }
  }

  _exportCsv() {
    if (!this.history.length) return;
    const headers = ['Timestamp', 'Mode', 'Profile', 'Ping_ms', 'Jitter_ms', 'Download_Mbps', 'Upload_Mbps', 'Bufferbloat', 'Stability_pct'];
    const rows = this.history.map((h) =>
      [h.timestamp, h.mode, h.profile, h.ping, h.jitter, h.downloadMbps, h.uploadMbps, h.bufferbloatGrade, h.stabilityScore].join(',')
    );
    this._triggerDownload([headers.join(','), ...rows].join('\n'), `netpulse-history-${Date.now()}.csv`, 'text/csv');
  }

  _exportJson() {
    if (!this.history.length) return;
    this._triggerDownload(JSON.stringify(this.history, null, 2), `netpulse-history-${Date.now()}.json`, 'application/json');
  }

  _triggerDownload(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  showToast(message) {
    this.dom.toast.textContent = message;
    this.dom.toast.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.dom.toast.hidden = true;
    }, 3200);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new NetPulseApp();
});
