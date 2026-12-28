import { PPQ } from '../core/constants';
import { getBarKeyMode, getDynamicVelocityAtTick } from '../core/meter';
import { getTrackKey, state } from '../core/state';
import { moveMidiByScaleSteps } from '../core/theory';
import type { ArpConfig, NoteEvent, Track } from '../core/types';

export interface PingPongDelayNodes {
  delayNode: DelayNode;
  delayNodeR: DelayNode;
  delayFeedback: GainNode;
  delayFeedbackR: GainNode;
  delayCrossLR: GainNode;
  delayCrossRL: GainNode;
  delayTone: BiquadFilterNode;
  delayReturn: GainNode;
}

export function buildPingPongDelay(ctx: BaseAudioContext, dest: AudioNode): PingPongDelayNodes {
  const delayNode = ctx.createDelay(4.0);
  const delayNodeR = ctx.createDelay(4.0);
  const delayFeedback = ctx.createGain();
  const delayFeedbackR = ctx.createGain();
  const delayCrossLR = ctx.createGain();
  const delayCrossRL = ctx.createGain();
  const delayTone = ctx.createBiquadFilter();
  delayTone.type = 'lowpass';
  const delayReturn = ctx.createGain();
  const dPanL = ctx.createStereoPanner(); dPanL.pan.value = -0.82;
  const dPanR = ctx.createStereoPanner(); dPanR.pan.value = 0.82;

  delayNode.connect(delayTone);
  delayTone.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayTone.connect(delayCrossLR);
  delayCrossLR.connect(delayNodeR);
  delayNodeR.connect(delayFeedbackR);
  delayFeedbackR.connect(delayNodeR);
  delayNodeR.connect(delayCrossRL);
  delayCrossRL.connect(delayNode);
  delayTone.connect(dPanL); dPanL.connect(delayReturn);
  delayNodeR.connect(dPanR); dPanR.connect(delayReturn);
  delayReturn.connect(dest);

  return { delayNode, delayNodeR, delayFeedback, delayFeedbackR, delayCrossLR, delayCrossRL, delayTone, delayReturn };
}

function getArpStepTicks(rate: ArpConfig['rate']): number {
  switch (rate) {
    case '1/4':  return PPQ;
    case '1/16': return PPQ / 4;
    case '1/8t': return Math.round(PPQ / 3);
    default:     return PPQ / 2;
  }
}

export function expandArpEvents(
  notes: NoteEvent[],
  arp: ArpConfig,
  baseTime: number,
  secPerTick: number,
  seedTick: number
): Array<{ midi: number; time: number; durSec: number; vel: number; tickOffset: number }> {
  const pitched = notes.filter((n) => !n.isRest);
  if (!pitched.length) return [];
  const stepTicks = getArpStepTicks(arp.rate);
  const maxDur = Math.max(...pitched.map((n) => n.durationTicks));
  const numSteps = Math.max(1, Math.floor(maxDur / stepTicks));
  const gateFrac = Math.max(0.18, Math.min(1, arp.gate / 100));
  const basePitches = [...new Set(pitched.map((n) => n.pitchMidi))].sort((a, b) => a - b);

  const pool: number[] = [];
  for (let o = 0; o < Math.max(1, Math.min(3, arp.octaves)); o++) {
    basePitches.forEach((p) => { if (p + o * 12 <= 108) pool.push(p + o * 12); });
  }
  if (!pool.length) return [];

  let seq = pool;
  if (arp.mode === 'down') seq = [...pool].reverse();
  else if (arp.mode === 'updown' && pool.length > 1) seq = [...pool, ...pool.slice(1, -1).reverse()];
  const avgVel = pitched.reduce((s, n) => s + n.velocity, 0) / pitched.length;

  const events: Array<{ midi: number; time: number; durSec: number; vel: number; tickOffset: number }> = [];
  for (let i = 0; i < numSteps; i++) {
    const tickOffset = i * stepTicks;
    const t = baseTime + tickOffset * secPerTick;
    const dSec = Math.max(0.05, stepTicks * gateFrac * secPerTick);
    if (arp.mode === 'chord') {
      pool.forEach((midi) => events.push({ midi, time: t, durSec: dSec, vel: avgVel, tickOffset }));
    } else {
      const midi = arp.mode === 'random'
        ? seq[Math.floor((Math.sin(i * 17.13 + seedTick * 0.03) * 0.5 + 0.5) * seq.length) % seq.length]
        : seq[i % seq.length];
      events.push({ midi, time: t, durSec: dSec, vel: avgVel, tickOffset });
    }
  }
  return events;
}

function isNoteTiedContinuation(note: NoteEvent, track: Track): boolean {
  if (note.isRest || track.role === 'rhythm') return false;
  return track.notes.some(
    (prev) =>
      prev.id !== note.id &&
      !prev.isRest &&
      prev.tied &&
      prev.pitchMidi === note.pitchMidi &&
      Math.abs(prev.startTick + prev.durationTicks - note.startTick) <= 15
  );
}

function getTiedTotalDuration(note: NoteEvent, track: Track): number {
  let end = note.startTick + note.durationTicks;
  let curr = note;
  let guard = 0;
  while (curr.tied && guard < 16) {
    guard++;
    const next = track.notes.find(
      (cand) => cand.id !== curr.id && !cand.isRest && cand.pitchMidi === note.pitchMidi && Math.abs(cand.startTick - end) <= 15
    );
    if (!next) break;
    end = next.startTick + next.durationTicks;
    curr = next;
  }
  return end - note.startTick;
}

export function scheduleExpressiveNote(
  track: Track,
  n: NoteEvent,
  time: number,
  secPerTick: number,
  barIdx: number,
  triggerFn: (midi: number, t: number, dSec: number, v: number) => void
): void {
  if (n.isRest || isNoteTiedContinuation(n, track)) return;

  const totalTicks = track.role === 'rhythm' ? n.durationTicks : getTiedTotalDuration(n, track);
  let durMult = 1.0;
  let vel = n.velocity;

  const dynVel = getDynamicVelocityAtTick(n.startTick, getTrackKey(track), state);
  if (dynVel !== null) vel = Math.max(0.15, Math.min(1.0, dynVel * (0.65 + n.velocity * 0.45)));

  const arts = n.articulations ?? [];
  if (arts.includes('staccato')) durMult = 0.42;
  if (arts.includes('staccatissimo')) durMult = 0.24;
  if (arts.includes('tenuto')) durMult = 0.98;
  if (arts.includes('fermata')) durMult = 1.65;
  if (arts.includes('accent')) vel = Math.min(1.0, vel * 1.22);
  if (arts.includes('marcato')) { vel = Math.min(1.0, vel * 1.32); durMult = Math.min(durMult, 0.72); }

  const baseDurSec = Math.max(0.05, totalTicks * secPerTick * durMult);
  const keyMode = getBarKeyMode(barIdx, state);

  if (track.role !== 'rhythm' && n.ornament) {
    const upper = moveMidiByScaleSteps(n.pitchMidi, 1, keyMode);
    const lower = moveMidiByScaleSteps(n.pitchMidi, -1, keyMode);
    if (n.ornament === 'grace') {
      const gDur = Math.min(0.06, baseDurSec * 0.25);
      triggerFn(lower, Math.max(0, time - gDur * 0.8), gDur, vel * 0.78);
      triggerFn(n.pitchMidi, time, baseDurSec, vel);
      return;
    }
    if (n.ornament === 'mordent') {
      const mDur = Math.min(0.065, baseDurSec * 0.2);
      triggerFn(n.pitchMidi, time, mDur, vel);
      triggerFn(lower, time + mDur, mDur, vel * 0.82);
      triggerFn(n.pitchMidi, time + mDur * 2, Math.max(0.04, baseDurSec - mDur * 2), vel * 0.95);
      return;
    }
    if (n.ornament === 'turn') {
      const q = Math.min(0.09, baseDurSec / 4);
      [upper, n.pitchMidi, lower, n.pitchMidi].forEach((p, idx) => {
        triggerFn(p, time + idx * q, idx === 3 ? Math.max(0.04, baseDurSec - 3 * q) : q * 0.95, vel * (idx === 3 ? 0.95 : 0.82));
      });
      return;
    }
    if (n.ornament === 'trill') {
      const stepSec = 0.068;
      const count = Math.max(2, Math.floor(baseDurSec / stepSec));
      for (let i = 0; i < count; i++) {
        triggerFn(i % 2 === 0 ? n.pitchMidi : upper, time + i * stepSec, stepSec * 0.92, vel * (i === 0 ? 1 : 0.78));
      }
      return;
    }
  }

  triggerFn(n.pitchMidi, time, baseDurSec, vel);
}
