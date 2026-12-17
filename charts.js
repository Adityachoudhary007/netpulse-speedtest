/**
 * NetPulse Telemetry Charts & Shareable PNG Card Renderer
 */

export class LiveThroughputChart {
  constructor(canvas, tooltipEl) {
    this.canvas = canvas;
    this.tooltipEl = tooltipEl;
    this.ctx = canvas.getContext('2d');
    this.dlPoints = []; // { elapsedSec, mbps, loadedPing }
    this.ulPoints = []; // { elapsedSec, mbps, loadedPing }
    this.unitFactor = 1;
    this.unitLabel = 'Mbps';
    this.unitDecimals = 1;
    this.hoverIndex = null;
    this.hoverSeries = null;

    this._bindEvents();
    this.resize();
  }

  setUnit(factor, label, decimals = 1) {
    this.unitFactor = factor;
    this.unitLabel = label;
    this.unitDecimals = decimals;
    this.draw();
  }

  reset() {
    this.dlPoints = [];
    this.ulPoints = [];
    this.hoverIndex = null;
    this.hoverSeries = null;
    if (this.tooltipEl) this.tooltipEl.hidden = true;
    this.draw();
  }

  addPoint(phase, point) {
    if (phase === 'download') {
      this.dlPoints.push(point);
    } else if (phase === 'upload') {
      this.ulPoints.push(point);
    }
    this.draw();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = rect.width;
    this.height = rect.height;
    this.draw();
  }

  _bindEvents() {
    window.addEventListener('resize', () => this.resize());
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.canvas.parentElement);
    }
    this.canvas.addEventListener('mousemove', (e) => this._handleHover(e));
    this.canvas.addEventListener('mouseleave', () => {
      this.hoverIndex = null;
      this.hoverSeries = null;
      if (this.tooltipEl) this.tooltipEl.hidden = true;
      this.draw();
    });
  }

  _handleHover(e) {
    const maxLen = Math.max(this.dlPoints.length, this.ulPoints.length);
    if (maxLen < 2 || !this.width) return;

    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padLeft = 46;
    const padRight = 14;
    const plotW = Math.max(10, this.width - padLeft - padRight);
    const ratio = Math.max(0, Math.min(1, (x - padLeft) / plotW));
    const idx = Math.round(ratio * (maxLen - 1));

    this.hoverIndex = idx;
    this.draw();

    if (!this.tooltipEl) return;
    const dl = this.dlPoints[idx];
    const ul = this.ulPoints[idx];
    if (!dl && !ul) {
      this.tooltipEl.hidden = true;
      return;
    }

    const formatVal = (mbps) => {
      const v = mbps * this.unitFactor;
      return v >= 100 && this.unitLabel !== 'MB/s' ? Math.round(v) : v.toFixed(this.unitDecimals);
    };
    const parts = [];
    if (dl) parts.push(`<span class="tt-dl">DL: ${formatVal(dl.mbps)} ${this.unitLabel}</span>`);
    if (ul) parts.push(`<span class="tt-ul">UL: ${formatVal(ul.mbps)} ${this.unitLabel}</span>`);
    const sec = (dl?.elapsedSec ?? ul?.elapsedSec ?? 0).toFixed(1);

    this.tooltipEl.innerHTML = `<div class="tt-time">${sec}s</div>${parts.join('')}`;
    this.tooltipEl.hidden = false;
    const leftPos = Math.min(this.width - 140, Math.max(12, x + 12));
    this.tooltipEl.style.left = `${leftPos}px`;
    this.tooltipEl.style.top = `10px`;
  }

  draw() {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.clearRect(0, 0, w, h);

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const gridColor = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.1)';
    const textColor = isLight ? 'rgba(51, 65, 85, 0.72)' : 'rgba(148, 163, 184, 0.7)';

    const padLeft = 46;
    const padRight = 14;
    const padTop = 16;
    const padBottom = 24;
    const plotW = Math.max(20, w - padLeft - padRight);
    const plotH = Math.max(20, h - padTop - padBottom);

    const allVals = [
      ...this.dlPoints.map((p) => p.mbps * this.unitFactor),
      ...this.ulPoints.map((p) => p.mbps * this.unitFactor),
    ];
    const rawMax = allVals.length ? Math.max(...allVals) : 100 * this.unitFactor;
    const yMax = this._niceCeil(Math.max(rawMax * 1.15, 10 * this.unitFactor));

    // Horizontal Gridlines & Y labels
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const y = padTop + (plotH * i) / ticks;
      const val = yMax * (1 - i / ticks);
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(w - padRight, y);
      ctx.stroke();

      ctx.fillStyle = textColor;
      const formatted = val >= 100 ? Math.round(val) : val >= 10 ? val.toFixed(0) : val.toFixed(1);
      ctx.fillText(String(formatted), padLeft - 8, y);
    }

    // Empty state hint
    if (this.dlPoints.length < 2 && this.ulPoints.length < 2) {
      ctx.fillStyle = textColor;
      ctx.font = '500 12px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Live throughput waveform appears during test', padLeft + plotW / 2, padTop + plotH / 2);
      return;
    }

    const maxLen = Math.max(this.dlPoints.length, this.ulPoints.length, 10);

    // Draw Download Series
    if (this.dlPoints.length >= 2) {
      this._drawSeries(this.dlPoints, maxLen, yMax, padLeft, padTop, plotW, plotH, {
        lineColor: '#22d3ee',
        fillTop: 'rgba(34, 211, 238, 0.28)',
        fillBottom: 'rgba(34, 211, 238, 0.0)',
      });
    }

    // Draw Upload Series
    if (this.ulPoints.length >= 2) {
      this._drawSeries(this.ulPoints, maxLen, yMax, padLeft, padTop, plotW, plotH, {
        lineColor: '#34d399',
        fillTop: 'rgba(52, 211, 153, 0.24)',
        fillBottom: 'rgba(52, 211, 153, 0.0)',
      });
    }

    // Hover marker
    if (this.hoverIndex !== null && maxLen > 1) {
      const x = padLeft + (this.hoverIndex / (maxLen - 1)) * plotW;
      ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.25)' : 'rgba(226, 232, 240, 0.28)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      this._drawHoverDot(this.dlPoints[this.hoverIndex], x, yMax, padTop, plotH, '#22d3ee', isLight);
      this._drawHoverDot(this.ulPoints[this.hoverIndex], x, yMax, padTop, plotH, '#34d399', isLight);
    }

    // Bottom axis label
    ctx.fillStyle = textColor;
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('0s', padLeft, h - 8);
    ctx.textAlign = 'right';
    const maxSec = Math.max(
      this.dlPoints[this.dlPoints.length - 1]?.elapsedSec || 0,
      this.ulPoints[this.ulPoints.length - 1]?.elapsedSec || 0
    );
    ctx.fillText(`${maxSec.toFixed(1)}s`, w - padRight, h - 8);
  }

  _drawHoverDot(point, x, yMax, padTop, plotH, color, isLight = false) {
    if (!point) return;
    const val = point.mbps * this.unitFactor;
    const y = padTop + plotH - Math.min(1, val / yMax) * plotH;
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    this.ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    this.ctx.fill();
    this.ctx.strokeStyle = isLight ? '#ffffff' : '#0b1120';
    this.ctx.lineWidth = 1.5;
    this.ctx.stroke();
  }

  _drawSeries(points, maxLen, yMax, padLeft, padTop, plotW, plotH, colors) {
    const ctx = this.ctx;
    const coords = points.map((pt, i) => {
      const val = pt.mbps * this.unitFactor;
      const x = padLeft + (i / Math.max(1, maxLen - 1)) * plotW;
      const y = padTop + plotH - Math.min(1, Math.max(0, val / yMax)) * plotH;
      return { x, y };
    });

    // Area gradient fill
    const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    grad.addColorStop(0, colors.fillTop);
    grad.addColorStop(1, colors.fillBottom);

    ctx.beginPath();
    ctx.moveTo(coords[0].x, padTop + plotH);
    ctx.lineTo(coords[0].x, coords[0].y);
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cx = (prev.x + curr.x) / 2;
      ctx.quadraticCurveTo(prev.x, prev.y, cx, (prev.y + curr.y) / 2);
    }
    const last = coords[coords.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.lineTo(last.x, padTop + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Stroke curve
    ctx.beginPath();
    ctx.moveTo(coords[0].x, coords[0].y);
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cx = (prev.x + curr.x) / 2;
      ctx.quadraticCurveTo(prev.x, prev.y, cx, (prev.y + curr.y) / 2);
    }
    ctx.lineTo(last.x, last.y);
    ctx.strokeStyle = colors.lineColor;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  _niceCeil(value) {
    if (value <= 0) return 10;
    const exp = Math.floor(Math.log10(value));
    const base = Math.pow(10, exp);
    const norm = value / base;
    let nice;
    if (norm <= 1.2) nice = 1.2;
    else if (norm <= 1.5) nice = 1.5;
    else if (norm <= 2) nice = 2;
    else if (norm <= 3) nice = 3;
    else if (norm <= 5) nice = 5;
    else if (norm <= 7.5) nice = 7.5;
    else nice = 10;
    return nice * base;
  }
}

/**
 * Renders a crisp high-resolution PNG shareable diagnostic card onto an offscreen canvas.
 */
export function renderShareCardCanvas(canvas, result, meta, unitInfo) {
  const ctx = canvas.getContext('2d');
  const w = 960;
  const h = 520;
  canvas.width = w;
  canvas.height = h;

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#070b16');
  bg.addColorStop(0.55, '#0d1528');
  bg.addColorStop(1, '#09111f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Ambient glow blobs
  const glow1 = ctx.createRadialGradient(180, 120, 10, 180, 120, 280);
  glow1.addColorStop(0, 'rgba(34, 211, 238, 0.22)');
  glow1.addColorStop(1, 'rgba(34, 211, 238, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, w, h);

  const glow2 = ctx.createRadialGradient(780, 400, 10, 780, 400, 300);
  glow2.addColorStop(0, 'rgba(52, 211, 153, 0.18)');
  glow2.addColorStop(1, 'rgba(52, 211, 153, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  // Outer border frame
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 2;
  _roundRect(ctx, 20, 20, w - 40, h - 40, 24);
  ctx.stroke();

  // Header Emblem + Title
  _drawMiniEmblem(ctx, 52, 43, 36);

  ctx.fillStyle = '#22d3ee';
  ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('NetPulse', 98, 70);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 15px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('Internet Speed & Latency Diagnostic', 214, 70);

  const dateText = new Date(result.timestamp).toLocaleString();
  ctx.textAlign = 'right';
  ctx.fillText(dateText, w - 52, 70);
  ctx.textAlign = 'left';

  // Primary Metric Cards
  const formatCardSpeed = (mbps) => {
    const v = (mbps || 0) * unitInfo.factor;
    if (v >= 100 && unitInfo.id !== 'mbs') return Math.round(v).toString();
    return v.toFixed(unitInfo.decimals ?? 1);
  };
  const dlVal = formatCardSpeed(result.downloadMbps);
  const ulVal = formatCardSpeed(result.uploadMbps);

  _drawCardBox(ctx, 52, 110, 412, 205, 'DOWNLOAD', dlVal, unitInfo.label, '#22d3ee', `Peak ${formatCardSpeed(result.downloadPeakMbps)} ${unitInfo.label}`);
  _drawCardBox(ctx, 496, 110, 412, 205, 'UPLOAD', ulVal, unitInfo.label, '#34d399', `Peak ${formatCardSpeed(result.uploadPeakMbps)} ${unitInfo.label}`);

  // Secondary Metrics Row
  const miniMetrics = [
    { label: 'PING', value: `${result.ping ?? '--'} ms`, color: '#818cf8' },
    { label: 'JITTER', value: `${result.jitter ?? '--'} ms`, color: '#c084fc' },
    { label: 'BUFFERBLOAT', value: `Grade ${result.bufferbloatGrade || 'A'}`, color: '#38bdf8' },
    { label: 'STABILITY', value: `${result.stabilityScore ?? 98}%`, color: '#34d399' },
  ];

  miniMetrics.forEach((m, i) => {
    const x = 52 + i * 218;
    const y = 340;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    _roundRect(ctx, x, y, 202, 92, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(m.label, x + 20, y + 32);

    ctx.fillStyle = m.color;
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.fillText(m.value, x + 20, y + 68);
  });

  // Footer
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 14px "Plus Jakarta Sans", system-ui, sans-serif';
  let connDesc = '';
  if (meta?.connectionType === 'wifi') {
    connDesc = meta.wifiName ? `Wi-Fi (${meta.wifiName})  •  ` : 'Wi-Fi  •  ';
  } else if (meta?.connectionType === 'mobile') {
    connDesc = 'Mobile Data  •  ';
  } else if (meta?.connectionType === 'ethernet') {
    connDesc = 'Ethernet  •  ';
  }
  const ispText = `${connDesc}${meta?.isp || 'Network'}  •  ${meta?.colo ? `Node ${meta.colo}` : result.mode.toUpperCase()}  •  Mode: ${result.mode.toUpperCase()}`;
  ctx.fillText(ispText, 52, 472);
}

function _drawCardBox(ctx, x, y, w, h, title, bigVal, unit, accent, subtext) {
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  _roundRect(ctx, x, y, w, h, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.font = '700 13px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(title, x + 28, y + 40);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 62px "JetBrains Mono", monospace';
  ctx.fillText(bigVal, x + 28, y + 122);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(unit, x + 28, y + 158);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.fillText(subtext, x + 28, y + 184);
}

function _drawMiniEmblem(ctx, ox, oy, size) {
  const s = size / 128;
  ctx.save();
  ctx.fillStyle = '#091124';
  _roundRect(ctx, ox + 4 * s, oy + 4 * s, 120 * s, 120 * s, 28 * s);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = Math.max(1.2, 2.5 * s);
  ctx.stroke();

  const cx = ox + 64 * s;
  const cy = oy + 66 * s;
  const r = 40 * s;

  ctx.beginPath();
  ctx.arc(cx, cy, r, (135 * Math.PI) / 180, (405 * Math.PI) / 180);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = Math.max(2, 8 * s);
  ctx.lineCap = 'round';
  ctx.stroke();

  const arcGrad = ctx.createLinearGradient(ox + 18 * s, oy + 98 * s, ox + 110 * s, oy + 28 * s);
  arcGrad.addColorStop(0, '#818cf8');
  arcGrad.addColorStop(0.5, '#22d3ee');
  arcGrad.addColorStop(1, '#34d399');
  ctx.beginPath();
  ctx.arc(cx, cy, r, (135 * Math.PI) / 180, (325 * Math.PI) / 180);
  ctx.strokeStyle = arcGrad;
  ctx.stroke();

  const pulseGrad = ctx.createLinearGradient(ox + 26 * s, oy + 68 * s, ox + 102 * s, oy + 60 * s);
  pulseGrad.addColorStop(0, '#22d3ee');
  pulseGrad.addColorStop(1, '#34d399');
  ctx.beginPath();
  ctx.moveTo(ox + 32 * s, oy + 68 * s);
  ctx.lineTo(ox + 46 * s, oy + 68 * s);
  ctx.lineTo(ox + 54 * s, oy + 46 * s);
  ctx.lineTo(ox + 65 * s, oy + 86 * s);
  ctx.lineTo(ox + 74 * s, oy + 56 * s);
  ctx.lineTo(ox + 81 * s, oy + 68 * s);
  ctx.lineTo(ox + 96 * s, oy + 68 * s);
  ctx.strokeStyle = pulseGrad;
  ctx.lineWidth = Math.max(1.8, 6 * s);
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(ox + 96.8 * s, oy + 43.1 * s, Math.max(1.8, 4.5 * s), 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function _roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
