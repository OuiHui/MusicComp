/**
 * Optional Web MIDI API hardware keyboard input integration.
 * Connects any class-compliant USB/Bluetooth MIDI controller for auditioning & live recording.
 */

export type MidiNoteCallback = (midiNote: number, velocity01: number) => void;

class MidiInputManager {
  private access: MIDIAccess | null = null;
  private connected = false;
  private deviceCount = 0;
  private onNoteOn: MidiNoteCallback | null = null;
  private onStatus: ((text: string) => void) | null = null;

  public get isConnected(): boolean {
    return this.connected;
  }

  public get devices(): number {
    return this.deviceCount;
  }

  public async connect(onNoteOn: MidiNoteCallback, onStatus: (text: string) => void): Promise<boolean> {
    this.onNoteOn = onNoteOn;
    this.onStatus = onStatus;
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      onStatus('Web MIDI is not supported in this browser.');
      return false;
    }
    try {
      this.access = await (navigator as Navigator & { requestMIDIAccess: () => Promise<MIDIAccess> }).requestMIDIAccess();
      this.bindInputs();
      this.access.onstatechange = () => this.bindInputs();
      this.connected = true;
      onStatus(this.deviceCount > 0 ? `MIDI connected (${this.deviceCount} device${this.deviceCount === 1 ? '' : 's'}).` : 'MIDI ready — plug in a keyboard.');
      return true;
    } catch {
      onStatus('MIDI permission denied or unavailable.');
      return false;
    }
  }

  private bindInputs(): void {
    if (!this.access) return;
    let count = 0;
    this.access.inputs.forEach((input) => {
      count++;
      input.onmidimessage = (ev: MIDIMessageEvent) => {
        const data = ev.data;
        if (!data || data.length < 3) return;
        const status = data[0] & 0xf0;
        const note = data[1];
        const vel = data[2];
        if (status === 0x90 && vel > 0 && this.onNoteOn) {
          this.onNoteOn(note, Math.max(0.12, +(vel / 127).toFixed(2)));
        }
      };
    });
    this.deviceCount = count;
    if (this.connected && this.onStatus) {
      this.onStatus(count > 0 ? `MIDI: ${count} input${count === 1 ? '' : 's'} active` : 'MIDI ready — no keyboard detected');
    }
  }
}

export const midiInput = new MidiInputManager();
