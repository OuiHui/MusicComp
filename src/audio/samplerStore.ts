/**
 * In-memory registry of user-imported decoded AudioBuffers for the Sampler engine.
 * Also caches reversed clones so `samplerReverse` plays cleanly in live & offline contexts.
 */
class SamplerStore {
  private buffers = new Map<string, AudioBuffer>();
  private reversedBuffers = new Map<string, AudioBuffer>();
  private names = new Map<string, string>();

  public async loadFile(sampleId: string, file: File, ctx: AudioContext): Promise<{ name: string; duration: number }> {
    const arr = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arr);
    this.buffers.set(sampleId, decoded);
    this.reversedBuffers.delete(sampleId);
    this.names.set(sampleId, file.name);
    return { name: file.name, duration: decoded.duration };
  }

  public setBuffer(sampleId: string, buf: AudioBuffer, name = 'Sample'): void {
    this.buffers.set(sampleId, buf);
    this.reversedBuffers.delete(sampleId);
    this.names.set(sampleId, name);
  }

  public getBuffer(sampleId: string | undefined, reverse = false): AudioBuffer | null {
    if (!sampleId) return null;
    const orig = this.buffers.get(sampleId);
    if (!orig) return null;
    if (!reverse) return orig;
    let rev = this.reversedBuffers.get(sampleId);
    if (!rev) {
      rev = new AudioBuffer({
        length: orig.length,
        numberOfChannels: orig.numberOfChannels,
        sampleRate: orig.sampleRate,
      });
      for (let ch = 0; ch < orig.numberOfChannels; ch++) {
        const src = orig.getChannelData(ch);
        const dst = rev.getChannelData(ch);
        for (let i = 0; i < src.length; i++) dst[i] = src[src.length - 1 - i];
      }
      this.reversedBuffers.set(sampleId, rev);
    }
    return rev;
  }

  public getName(sampleId: string | undefined): string {
    if (!sampleId) return '';
    return this.names.get(sampleId) ?? '';
  }

  public hasSample(sampleId: string | undefined): boolean {
    return Boolean(sampleId && this.buffers.has(sampleId));
  }

  public clear(sampleId: string): void {
    this.buffers.delete(sampleId);
    this.reversedBuffers.delete(sampleId);
    this.names.delete(sampleId);
  }
}

export const samplerStore = new SamplerStore();
