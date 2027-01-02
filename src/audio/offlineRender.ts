import { evaluateAutomation, getAutomationLane } from '../core/automation';
import { PPQ, STEP_TICKS } from '../core/constants';
import { expandPlaybackBarOrder, getBarDurationTicks, getBarStartTick, getBarTempo } from '../core/meter';
import { getAllTracks, getDrumPadConfig, getTotalBars, getTrackArp, getTrackKey, getTrackMixer, isCoreTrackRemoved, state } from '../core/state';
import type { NoteEvent } from '../core/types';
import { buildPingPongDelay, expandArpEvents, scheduleExpressiveNote } from './audioRouting';
import { applyChannelFXSettings, buildChannelFXRack } from './fxRack';
import { sf2Store } from './sf2Store';
import { soundfontStore } from './soundfontStore';
import {
  buildReverbImpulse,
  createNoiseBuffer,
  encodeWavBytes,
  getDelaySeconds,
  getDrumKit,
  synthesizeDrumVoice,
  synthesizeSynthVoice,
} from './synthVoices';

export async function renderSongToWavOffline(onlyTrackKey?: string): Promise<Uint8Array> {
  const sr = 44100;
  const playOrder = expandPlaybackBarOrder(state, 0, getTotalBars(state) - 1);

  const barTimings: Array<{ barIdx: number; startSec: number; secPerTick: number }> = [];
  let cursorSec = 0;
  for (const barIdx of playOrder) {
    const barDur = getBarDurationTicks(barIdx, state);
    const secPerTick = 60 / Math.max(40, getBarTempo(barIdx, state)) / PPQ;
    barTimings.push({ barIdx, startSec: cursorSec, secPerTick });
    cursorSec += barDur * secPerTick;
  }

  const totalFrames = Math.ceil((cursorSec + 2.0) * sr);
  const off = new OfflineAudioContext(2, totalFrames, sr);
  const noise = createNoiseBuffer(off);
  const kit = getDrumKit(state.drumKit);

  const eqL = off.createBiquadFilter(); eqL.type = 'lowshelf'; eqL.frequency.value = 180; eqL.gain.value = state.master.eqLow;
  const eqM = off.createBiquadFilter(); eqM.type = 'peaking'; eqM.frequency.value = 1200; eqM.Q.value = 1.0; eqM.gain.value = state.master.eqMid;
  const eqH = off.createBiquadFilter(); eqH.type = 'highshelf'; eqH.frequency.value = 4800; eqH.gain.value = state.master.eqHigh;
  const comp = off.createDynamicsCompressor();
  comp.threshold.value = state.master.compThreshold;
  comp.ratio.value = Math.max(1, state.master.compRatio);
  const masterGain = off.createGain();
  masterGain.gain.value = state.masterVolume;
  const lim = off.createDynamicsCompressor();
  lim.threshold.value = state.master.limiterCeiling;
  lim.ratio.value = 20;
  lim.attack.value = 0.002;
  eqL.connect(eqM); eqM.connect(eqH); eqH.connect(comp); comp.connect(masterGain); masterGain.connect(lim); lim.connect(off.destination);

  const scGain = off.createGain();
  scGain.connect(eqL);
  if (state.sidechainDepth > 0 && !isCoreTrackRemoved('rhythm', state)) {
    const dip = Math.max(0.14, 1 - (state.sidechainDepth / 100) * 0.82);
    const relSec = Math.max(0.05, Math.min(0.6, state.master.sidechainRelease ?? 0.22));
    barTimings.forEach(({ barIdx, startSec, secPerTick }) => {
      const bStart = getBarStartTick(barIdx, state);
      const bEnd = bStart + getBarDurationTicks(barIdx, state);
      state.tracks.rhythm.notes
        .filter((n) => !n.isRest && n.pitchMidi === 36 && n.startTick >= bStart && n.startTick < bEnd)
        .forEach((n) => {
          const local = n.startTick - bStart;
          const swingOff = Math.floor(local / STEP_TICKS) % 2 === 1 ? (state.swing / 100) * (STEP_TICKS * secPerTick * 0.65) : 0;
          const kickWhen = Math.max(0, startSec + local * secPerTick + swingOff);
          scGain.gain.setValueAtTime(dip, kickWhen);
          scGain.gain.exponentialRampToValueAtTime(1.0, kickWhen + relSec);
        });
    });
  }

  const revPre = off.createDelay(0.2);
  revPre.delayTime.value = Math.max(0, Math.min(0.15, (state.master.reverbPreDelay ?? 16) / 1000));
  const rev = off.createConvolver();
  rev.buffer = buildReverbImpulse(off, state.master.reverbType, state.master.reverbDecay, state.master.reverbDamping);
  const revRet = off.createGain();
  revRet.gain.value = state.master.reverbReturn / 100;
  revPre.connect(rev); rev.connect(revRet); revRet.connect(eqL);

  const dSec = getDelaySeconds(state.master.delayDivision, state.bpm);
  const pp = state.master.delayPingPong ?? true;
  const fb = Math.min(0.85, state.master.delayFeedback / 100);
  const dNodes = buildPingPongDelay(off, eqL);
  dNodes.delayNode.delayTime.value = dSec;
  dNodes.delayNodeR.delayTime.value = pp ? dSec : dSec * 0.5;
  dNodes.delayFeedback.gain.value = pp ? 0 : fb;
  dNodes.delayFeedbackR.gain.value = 0;
  dNodes.delayCrossLR.gain.value = pp ? fb * 0.92 : 0.35;
  dNodes.delayCrossRL.gain.value = pp ? fb * 0.92 : 0;
  dNodes.delayTone.frequency.value = Math.max(500, state.master.delayTone);
  dNodes.delayReturn.gain.value = state.master.delayReturn / 100;

  const anySolo = getAllTracks(state).some((t) => t.solo);
  const expressive = state.timingMode === 'expressive';

  // Ensure every active acoustic track's local .sf2 or CDN SoundFont samples are ready for offline WAV rendering
  await sf2Store.hydrateFromDb();
  await Promise.all(
    getAllTracks(state).map((track) => {
      const key = getTrackKey(track);
      if (track.role === 'rhythm') return Promise.resolve(false);
      if (onlyTrackKey ? key !== onlyTrackKey : !(anySolo ? track.solo : !track.muted)) return Promise.resolve(false);
      const midis = [...new Set(track.notes.filter((n) => !n.isRest).map((n) => n.pitchMidi))];
      if (sf2Store.resolveBinding(track.instrumentId, track.synth.engine)) {
        return sf2Store.preloadInstrument(off, track.instrumentId, track.synth.engine, midis);
      }
      if (!soundfontStore.shouldUseSoundfont(track.instrumentId, track.synth.engine)) return Promise.resolve(false);
      return soundfontStore.preloadInstrument(off, track.instrumentId, midis);
    })
  );

  getAllTracks(state).forEach((track) => {
    const key = getTrackKey(track);
    if (onlyTrackKey ? key !== onlyTrackKey : !(anySolo ? track.solo : !track.muted)) return;
    const m = getTrackMixer(track);
    const useSc = m.sidechainEnabled ?? (track.role === 'harmony' || track.role === 'bass');

    const fx = buildChannelFXRack(off);
    applyChannelFXSettings(fx, m, 0, true);
    const fad = off.createGain(); fad.gain.value = track.volume;
    const rs = off.createGain(); rs.gain.value = (m.reverbSend / 100) * 0.72;
    const ds = off.createGain(); ds.gain.value = (m.delaySend / 100) * 0.65;

    fx.output.connect(fad);
    fad.connect(useSc ? scGain : eqL);
    fad.connect(rs); fad.connect(ds); rs.connect(revPre); ds.connect(dNodes.delayNode);

    const tickToSec = (tick: number) => {
      for (const bt of barTimings) {
        const bs = getBarStartTick(bt.barIdx, state);
        const bd = getBarDurationTicks(bt.barIdx, state);
        if (tick >= bs && tick <= bs + bd) return bt.startSec + (tick - bs) * bt.secPerTick;
      }
      return 0;
    };
    const scheduleRamp = (param: AudioParam, lane: ReturnType<typeof getAutomationLane>, scale: (v: number) => number) => {
      if (!lane?.points.length) return;
      param.setValueAtTime(scale(lane.points[0].value), 0);
      lane.points.forEach((pt) => param.linearRampToValueAtTime(scale(pt.value), tickToSec(pt.tick)));
    };
    scheduleRamp(fad.gain, getAutomationLane(state, key, 'volume'), (v) => v);
    scheduleRamp(fx.pan.pan, getAutomationLane(state, key, 'pan'), (v) => v);
    scheduleRamp(rs.gain, getAutomationLane(state, key, 'reverbSend'), (v) => (v / 100) * 0.72);
    scheduleRamp(ds.gain, getAutomationLane(state, key, 'delaySend'), (v) => (v / 100) * 0.65);

    const cutoffLane = getAutomationLane(state, key, 'cutoff');

    barTimings.forEach(({ barIdx, startSec, secPerTick }) => {
      const bStart = getBarStartTick(barIdx, state);
      const bEnd = bStart + getBarDurationTicks(barIdx, state);
      const barNotes = track.notes.filter((n) => !n.isRest && n.startTick >= bStart && n.startTick < bEnd);
      if (!barNotes.length) return;
      const barBpm = getBarTempo(barIdx, state);

      if (track.role !== 'rhythm') {
        const arp = getTrackArp(track);
        if (arp.mode !== 'off') {
          const byTick = new Map<number, NoteEvent[]>();
          barNotes.forEach((n) => {
            const bucket = byTick.get(n.startTick) ?? [];
            bucket.push(n);
            byTick.set(n.startTick, bucket);
          });
          byTick.forEach((group, tick) => {
            const baseT = Math.max(0, startSec + (tick - bStart) * secPerTick);
            expandArpEvents(group, arp, baseT, secPerTick, tick).forEach((ev) => {
              const autoCut = evaluateAutomation(cutoffLane, tick + ev.tickOffset);
              const patch = autoCut !== null ? { ...track.synth, cutoff: autoCut } : track.synth;
              synthesizeSynthVoice({ ctx: off, noiseBuffer: noise, midi: ev.midi, time: ev.time, durSec: ev.durSec, vel: ev.vel, dest: fx.input, vol: 1.0, patch, instrumentId: track.instrumentId, bpm: barBpm });
            });
          });
          return;
        }
      }

      let prevMidi: number | null = null;
      barNotes.forEach((n, idx) => {
        const local = n.startTick - bStart;
        const swingOff = Math.floor(local / STEP_TICKS) % 2 === 1 ? (state.swing / 100) * (STEP_TICKS * secPerTick * 0.65) : 0;
        const strumOff = expressive && track.role === 'harmony' ? (idx % 4) * ((state.chords.find((c) => c.bar === barIdx)?.strum ?? 0) / 1000) : 0;
        const t = Math.max(0, startSec + local * secPerTick + swingOff + strumOff);
        const autoCut = evaluateAutomation(cutoffLane, n.startTick);
        const patch = track.role !== 'rhythm' && autoCut !== null ? { ...track.synth, cutoff: autoCut } : track.role !== 'rhythm' ? track.synth : null;

        scheduleExpressiveNote(track, n, t, secPerTick, barIdx, (midi, nt, durSec, vel) => {
          if (track.role === 'rhythm') {
            synthesizeDrumVoice(off, noise, fx.input, kit, midi, nt, vel, 1.0, undefined, getDrumPadConfig(midi, state));
          } else {
            synthesizeSynthVoice({ ctx: off, noiseBuffer: noise, midi, time: nt, durSec, vel, dest: fx.input, vol: 1.0, patch: patch!, instrumentId: track.instrumentId, prevMidi, bpm: barBpm });
            prevMidi = midi;
          }
        });
      });
    });
  });

  const rendered = await off.startRendering();
  const channels = Array.from({ length: rendered.numberOfChannels }, (_, ch) => rendered.getChannelData(ch));
  return encodeWavBytes(channels, sr);
}
