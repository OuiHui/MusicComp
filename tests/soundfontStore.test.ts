import { describe, expect, it } from 'vitest';
import {
  INSTRUMENT_SOUNDFONT_MAP,
  SOUNDFONT_MAX_GAIN,
  SOUNDFONT_TARGET_RMS,
  computeSoundfontMakeupGain,
  getSoundfontGmName,
  getSoundfontUrl,
  noteNameToMidi,
  parseMidiJsSoundfont,
  soundfontStore,
} from '../src/audio/soundfontStore';
import { getInstrumentById } from '../src/core/instruments';

describe('MusyngKite SoundFont Store', () => {
  it('parses MIDI.js note names (sharps & flats) accurately', () => {
    expect(noteNameToMidi('A0')).toBe(21);
    expect(noteNameToMidi('C4')).toBe(60);
    expect(noteNameToMidi('Db4')).toBe(61);
    expect(noteNameToMidi('F#4')).toBe(66);
    expect(noteNameToMidi('Bb4')).toBe(70);
    expect(noteNameToMidi('C8')).toBe(108);
    expect(noteNameToMidi('bad')).toBeNull();
  });

  it('safely parses midi-js-soundfonts mp3 JS payloads without eval', () => {
    const c4Bytes = Buffer.from('FAKE_MP3_C4').toString('base64');
    const eb4Bytes = Buffer.from('FAKE_MP3_EB4').toString('base64');
    const script = `if (typeof(MIDI) === 'undefined') var MIDI = {};
MIDI.Soundfont = MIDI.Soundfont || {};
MIDI.Soundfont.acoustic_grand_piano = {
  "C4": "data:audio/mp3;base64,${c4Bytes}",
  "Eb4": "data:audio/mp3;base64,${eb4Bytes}"
};`;
    const parsed = parseMidiJsSoundfont(script);
    expect(parsed.size).toBe(2);
    expect(parsed.has(60)).toBe(true);
    expect(parsed.has(63)).toBe(true);
    expect(Buffer.from(parsed.get(60)!).toString('utf8')).toBe('FAKE_MP3_C4');
    expect(Buffer.from(parsed.get(63)!).toString('utf8')).toBe('FAKE_MP3_EB4');
  });

  it('maps core acoustic instruments to GM soundfonts and leaves electronic synths on synth engine', () => {
    const mustHave = [
      'grand-piano', 'electric-piano', 'harpsichord', 'pipe-organ', 'celesta', 'vibraphone', 'marimba',
      'nylon-guitar', 'steel-guitar', 'electric-guitar', 'electric-bass', 'concert-harp',
      'violin', 'viola', 'cello', 'contrabass', 'string-ensemble', 'pizzicato',
      'piccolo', 'flute', 'oboe', 'clarinet', 'bassoon', 'alto-sax', 'tenor-sax',
      'trumpet', 'muted-trumpet', 'flugelhorn', 'french-horn', 'trombone', 'bass-trombone', 'euphonium', 'tuba', 'brass-section',
      'bright-piano', 'honky-tonk', 'wurlitzer-ep', 'clavinet', 'accordion', 'glockenspiel', 'xylophone', 'timpani',
      'jazz-guitar', 'upright-bass', 'fretless-bass', 'slap-bass', 'banjo',
      'tremolo-strings', 'slow-strings', 'alto-flute', 'english-horn', 'bass-clarinet', 'contrabassoon', 'soprano-sax', 'baritone-sax',
      'soprano-voice', 'alto-voice', 'tenor-voice', 'bass-voice', 'choir-aah', 'choir-ooh',
      'kalimba', 'koto', 'sitar-pluck', 'steel-drum',
    ];
    for (const id of mustHave) {
      expect(INSTRUMENT_SOUNDFONT_MAP[id]).toBeTruthy();
      expect(getInstrumentById(id).id).toBe(id);
    }
    expect(getSoundfontGmName('grand-piano')).toBe('acoustic_grand_piano');
    expect(getSoundfontGmName('concert-harp')).toBe('orchestral_harp');
    expect(getSoundfontGmName('choir-aah')).toBe('choir_aahs');
    expect(getSoundfontGmName('supersaw-lead')).toBeNull();
    expect(getSoundfontGmName('bass-808')).toBeNull();
    expect(getSoundfontGmName('warm-pad')).toBeNull();
  });

  it('builds valid MusyngKite and FluidR3_GM CDN URLs', () => {
    expect(getSoundfontUrl('MusyngKite', 'acoustic_grand_piano')).toBe(
      'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/acoustic_grand_piano-mp3.js'
    );
    expect(getSoundfontUrl('FluidR3_GM', 'orchestral_harp')).toBe(
      'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/orchestral_harp-mp3.js'
    );
  });

  it('defaults to MusyngKite and respects off bank + Sound Lab engine overrides', () => {
    expect(soundfontStore.getBank()).toBe('MusyngKite');
    expect(soundfontStore.shouldUseSoundfont('grand-piano', 'analog')).toBe(true);
    expect(soundfontStore.shouldUseSoundfont('concert-harp', 'pluck')).toBe(true);
    expect(soundfontStore.shouldUseSoundfont('trumpet', 'analog')).toBe(true);
    expect(soundfontStore.shouldUseSoundfont('choir-aah', 'formant')).toBe(true);

    // Respect user engine override in Sound Lab
    expect(soundfontStore.shouldUseSoundfont('grand-piano', 'sampler')).toBe(false);
    expect(soundfontStore.shouldUseSoundfont('trumpet', 'wavetable')).toBe(false);
    expect(soundfontStore.shouldUseSoundfont('concert-harp', 'fm4')).toBe(false);

    // Switching bank to 'off' disables SoundFonts cleanly
    soundfontStore.setBank('off');
    expect(soundfontStore.shouldUseSoundfont('grand-piano', 'analog')).toBe(false);
    expect(soundfontStore.getStatusForInstrument('grand-piano', 'analog')).toBe('synth');

    // Restore default
    soundfontStore.setBank('MusyngKite');
    expect(soundfontStore.getBank()).toBe('MusyngKite');
  });

  it('normalizes quiet and hot soundfont sample buffers toward target RMS without clipping', () => {
    const sr = 44100;
    const makeSine = (amp: number, sec = 0.5) => {
      const buf = new Float32Array(Math.floor(sr * sec));
      for (let i = 0; i < buf.length; i++) buf[i] = amp * Math.sin((2 * Math.PI * 440 * i) / sr);
      return buf;
    };

    // Quiet violin-like sample (amp 0.06 -> RMS ~0.042) gets boosted cleanly to target RMS
    const quietGain = computeSoundfontMakeupGain(makeSine(0.06), sr);
    expect(quietGain).toBeGreaterThan(3.5);
    expect(quietGain * (0.06 / Math.SQRT2)).toBeCloseTo(SOUNDFONT_TARGET_RMS, 2);

    // Hot piano/brass-like sample (amp 0.85 -> RMS ~0.60) gets attenuated to match
    const hotGain = computeSoundfontMakeupGain(makeSine(0.85), sr);
    expect(hotGain).toBeLessThan(0.5);

    // Extremely quiet sample stays bounded by SOUNDFONT_MAX_GAIN
    expect(computeSoundfontMakeupGain(makeSine(0.015), sr)).toBe(SOUNDFONT_MAX_GAIN);

    // Silent buffer is never amplified
    expect(computeSoundfontMakeupGain(new Float32Array(sr), sr)).toBe(1.0);
  });
});
