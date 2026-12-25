import { audioEngine } from '../audio/engine';

function prepareHiDpiCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(100, canvas.clientWidth || 360);
  const h = Math.max(60, canvas.clientHeight || 132);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

/** Find rising zero-crossing index to stabilize oscilloscope waveform display */
function findTriggerIndex(td: Uint8Array): number {
  const searchLimit = Math.floor(td.length / 2);
  for (let i = 1; i < searchLimit; i++) {
    if (td[i - 1] < 128 && td[i] >= 128) return i;
  }
  return 0;
}

export function drawSoundLabMeters(): void {
  const sc = document.getElementById('canvas-scope') as HTMLCanvasElement | null;
  const sp = document.getElementById('canvas-spectrum') as HTMLCanvasElement | null;
  if (!sc || !sp) return;

  const sPrep = prepareHiDpiCanvas(sc);
  const fPrep = prepareHiDpiCanvas(sp);
  if (!sPrep || !fPrep) return;

  const { ctx: sCtx, w: sw, h: sh } = sPrep;
  const { ctx: fCtx, w: fw, h: fh } = fPrep;

  // Clear matte graphite wells
  sCtx.fillStyle = '#0D0E10';
  sCtx.fillRect(0, 0, sw, sh);
  fCtx.fillStyle = '#0D0E10';
  fCtx.fillRect(0, 0, fw, fh);

  // Subtle oscilloscope graticule
  sCtx.strokeStyle = 'rgba(232,228,218,0.09)';
  sCtx.lineWidth = 1;
  sCtx.beginPath();
  sCtx.moveTo(0, sh / 2);
  sCtx.lineTo(sw, sh / 2);
  sCtx.moveTo(sw / 2, 0);
  sCtx.lineTo(sw / 2, sh);
  sCtx.stroke();

  const td = audioEngine.getTimeDomainData();
  const fd = audioEngine.getFrequencyData();

  if (td) {
    const start = findTriggerIndex(td);
    const viewSamples = Math.min(512, td.length - start);
    const stepX = sw / viewSamples;

    sCtx.strokeStyle = '#E59B38';
    sCtx.lineWidth = 1.65;
    sCtx.beginPath();
    for (let i = 0; i < viewSamples; i++) {
      const y = (td[start + i] / 128) * (sh / 2);
      if (i === 0) sCtx.moveTo(0, y);
      else sCtx.lineTo(i * stepX, y);
    }
    sCtx.stroke();
  }

  if (fd) {
    const bars = 56;
    const bw = fw / bars;
    for (let i = 0; i < bars; i++) {
      const bin = Math.min(fd.length - 1, Math.floor(Math.pow(i / bars, 1.65) * fd.length * 0.52));
      const h = (fd[bin] / 255) * (fh - 18);
      fCtx.fillStyle = i < 12 ? '#E59B38' : '#E8E4DA';
      fCtx.fillRect(i * bw + 1, fh - 15 - h, Math.max(1.5, bw - 2), h);
    }
  }

  fCtx.fillStyle = '#8C8880';
  fCtx.font = '9px IBM Plex Mono, monospace';
  ['60Hz', '250Hz', '1kHz', '4kHz', '12kHz'].forEach((lbl, idx) => {
    fCtx.fillText(lbl, 4 + idx * ((fw - 36) / 4), fh - 3);
  });
}

let smoothedPeak = 0;

export function drawPeakMeter(): void {
  const canvas = document.getElementById('canvas-peak') as HTMLCanvasElement | null;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const peak = audioEngine.getPeakLevel();
  smoothedPeak = Math.max(peak, smoothedPeak * 0.88);

  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#111214';
  ctx.fillRect(0, 0, w, h);

  const segs = 8;
  const sw = (w - (segs - 1) * 1.5) / segs;
  for (let i = 0; i < segs; i++) {
    const threshold = (i + 1) / segs;
    const lit = smoothedPeak >= threshold - 0.08;
    ctx.fillStyle = lit
      ? (i >= 7 ? '#E05A3A' : i >= 5 ? '#F0A943' : '#4FA88B')
      : '#23262B';
    ctx.fillRect(i * (sw + 1.5), 1.5, sw, h - 3);
  }
}
