import { uid } from './theory';
import type { AppState, AutomationLane, AutomationParam } from './types';

export interface AutoParamMeta {
  id: AutomationParam;
  label: string;
  min: number;
  max: number;
  color: string;
  format: (v: number) => string;
}

export const AUTO_PARAMS: AutoParamMeta[] = [
  { id: 'volume',     label: 'Volume',        min: 0,   max: 1,     color: '#4FA88B', format: (v) => `${Math.round(v * 100)}%` },
  { id: 'pan',        label: 'Pan',           min: -1,  max: 1,     color: '#5A9BD4', format: (v) => (Math.abs(v) < 0.04 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`) },
  { id: 'cutoff',     label: 'Filter Cutoff', min: 120, max: 15000, color: '#E5A23A', format: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}Hz`) },
  { id: 'reverbSend', label: 'Reverb Send',   min: 0,   max: 100,   color: '#A78BFA', format: (v) => `${Math.round(v)}%` },
  { id: 'delaySend',  label: 'Delay Send',    min: 0,   max: 100,   color: '#38BDF8', format: (v) => `${Math.round(v)}%` },
];

export function getAutoParamMeta(param: AutomationParam): AutoParamMeta {
  return AUTO_PARAMS.find((p) => p.id === param) ?? AUTO_PARAMS[0];
}

export function getAutomationLane(s: AppState, trackKey: string, param: AutomationParam): AutomationLane | undefined {
  return (s.automations ?? []).find((l) => l.trackKey === trackKey && l.param === param);
}

/** Linearly interpolate an automation lane at a given tick */
export function evaluateAutomation(lane: AutomationLane | undefined, tick: number): number | null {
  if (!lane || !lane.points.length) return null;
  const pts = lane.points;
  if (tick <= pts[0].tick) return pts[0].value;
  if (tick >= pts[pts.length - 1].tick) return pts[pts.length - 1].value;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (tick >= a.tick && tick <= b.tick) {
      const span = b.tick - a.tick;
      if (span <= 0) return b.value;
      const frac = (tick - a.tick) / span;
      return a.value + (b.value - a.value) * frac;
    }
  }
  return pts[pts.length - 1].value;
}

export function upsertAutomationPoint(s: AppState, trackKey: string, param: AutomationParam, tick: number, value: number): AutomationLane {
  if (!s.automations) s.automations = [];
  const meta = getAutoParamMeta(param);
  const clamped = Math.max(meta.min, Math.min(meta.max, value));
  let lane = s.automations.find((l) => l.trackKey === trackKey && l.param === param);
  if (!lane) {
    lane = { id: `auto-${uid()}`, trackKey, param, points: [] };
    s.automations.push(lane);
  }
  const existing = lane.points.find((p) => Math.abs(p.tick - tick) <= 20);
  if (existing) {
    existing.tick = Math.max(0, Math.round(tick));
    existing.value = clamped;
  } else {
    lane.points.push({ tick: Math.max(0, Math.round(tick)), value: clamped });
  }
  lane.points.sort((a, b) => a.tick - b.tick);
  return lane;
}

export function removeAutomationPoint(s: AppState, trackKey: string, param: AutomationParam, idx: number): void {
  const lane = getAutomationLane(s, trackKey, param);
  if (!lane) return;
  lane.points.splice(idx, 1);
  if (!lane.points.length) {
    s.automations = (s.automations ?? []).filter((l) => l.id !== lane.id);
  }
}

export function clearAutomationLane(s: AppState, trackKey: string, param: AutomationParam): void {
  if (!s.automations) return;
  s.automations = s.automations.filter((l) => !(l.trackKey === trackKey && l.param === param));
}
