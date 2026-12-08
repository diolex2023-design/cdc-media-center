import type { AudioDeckState, AudioTrackItem } from '../../shared/types';
import { resolveAssetUrl } from '../services/api';
import { resolveCloudOrOfflineMediaUrl } from '../services/mediaOfflineCache';

export interface AudioOutputDeviceInfo {
  deviceId: string;
  label: string;
}

class SingleDeckController {
  readonly deck: 'primary' | 'secondary';
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private audioEl: HTMLAudioElement;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private synthOscillators: OscillatorNode[] = [];
  private synthGain: GainNode | null = null;
  private synthTimer: number | null = null;
  private dataArray: Uint8Array<ArrayBuffer> | null = null;
  private currentTrackId: string | null = null;
  private synthStartedAtMs: number | null = null;
  private synthOffsetSec = 0;
  private synthDurationSec = 180;
  private synthActive = false;
  private onTrackEndCallback?: () => void;

  constructor(deck: 'primary' | 'secondary', onTrackEnd?: () => void) {
    this.deck = deck;
    this.onTrackEndCallback = onTrackEnd;
    this.audioEl = new Audio();
    this.audioEl.preload = 'auto';
    this.audioEl.addEventListener('ended', () => {
      this.onTrackEndCallback?.();
    });
  }

  private ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.dataArray = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private stopSynth() {
    if (this.synthActive && this.synthStartedAtMs !== null) {
      this.synthOffsetSec += (Date.now() - this.synthStartedAtMs) / 1000;
      this.synthStartedAtMs = null;
    }
    this.synthActive = false;
    if (this.synthTimer) {
      window.clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    for (const osc of this.synthOscillators) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // ignore
      }
    }
    this.synthOscillators = [];
    if (this.synthGain) {
      try {
        this.synthGain.disconnect();
      } catch {
        // ignore
      }
      this.synthGain = null;
    }
  }

  private startAmbientSynth(preset: AudioTrackItem['synthPreset'] = 'warm-pad') {
    this.stopSynth();
    this.ensureContext();
    if (!this.ctx || !this.gainNode) return;
    this.synthActive = true;
    this.synthStartedAtMs = Date.now();

    const presets: Record<string, number[][]> = {
      'warm-pad': [
        [130.81, 196.0, 246.94, 329.63], // Cmaj7
        [174.61, 220.0, 261.63, 349.23], // Fmaj7
        [146.83, 220.0, 261.63, 329.63], // Dm9
        [196.0, 246.94, 293.66, 392.0], // G6
      ],
      'soft-piano': [
        [261.63, 329.63, 392.0],
        [220.0, 261.63, 329.63],
        [174.61, 220.0, 261.63],
        [196.0, 246.94, 293.66],
      ],
      'strings-amber': [
        [146.83, 220.0, 293.66, 369.99],
        [196.0, 246.94, 293.66, 392.0],
        [164.81, 246.94, 329.63, 392.0],
        [110.0, 220.0, 277.18, 329.63],
      ],
      'deep-worship': [
        [196.0, 293.66, 392.0, 493.88],
        [164.81, 246.94, 329.63, 392.0],
        [130.81, 196.0, 261.63, 329.63],
        [146.83, 220.0, 293.66, 369.99],
      ],
    };

    const chords = presets[preset || 'warm-pad'] || presets['warm-pad'];
    let chordIdx = 0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = preset === 'soft-piano' ? 1100 : 680;
    this.synthGain = this.ctx.createGain();
    this.synthGain.gain.value = 0.14;
    this.synthGain.connect(filter);
    filter.connect(this.gainNode);

    const playChord = (freqs: number[]) => {
      for (const osc of this.synthOscillators) {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          // ignore
        }
      }
      this.synthOscillators = freqs.map((f, i) => {
        const osc = this.ctx!.createOscillator();
        osc.type = i % 2 === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(f, this.ctx!.currentTime);
        osc.detune.setValueAtTime((i - 1.5) * 4, this.ctx!.currentTime);
        osc.connect(this.synthGain!);
        osc.start();
        return osc;
      });
    };

    playChord(chords[0]);
    this.synthTimer = window.setInterval(() => {
      chordIdx = (chordIdx + 1) % chords.length;
      playChord(chords[chordIdx]);
    }, 4500);
  }

  async syncWithState(state: AudioDeckState) {
    this.ensureContext();
    if (!this.ctx || !this.gainNode) return;

    const targetGain = state.muted ? 0 : Math.max(0, Math.min(1, state.volume / 100));
    const fadeSec = Math.max(0.05, (state.fadeMs || 600) / 1000);
    this.gainNode.gain.cancelScheduledValues(this.ctx.currentTime);
    this.gainNode.gain.linearRampToValueAtTime(targetGain, this.ctx.currentTime + fadeSec);
    this.audioEl.loop = state.loop;

    // Audio Output routing (setSinkId where supported by Chromium/Windows)
    if (state.outputDeviceId && typeof (this.audioEl as any).setSinkId === 'function') {
      try {
        const sinkTarget = state.outputDeviceId === 'default' || state.outputDeviceId === 'aux-bus' ? '' : state.outputDeviceId;
        await (this.audioEl as any).setSinkId(sinkTarget);
      } catch {
        // Fallback silently if device permission not yet granted
      }
    }

    const track = state.currentTrack;
    if (state.status === 'playing' && track) {
      if (track.url) {
        this.stopSynth();
        const resolvedUrl = await resolveCloudOrOfflineMediaUrl(resolveAssetUrl(track.url), track.id);
        if (!resolvedUrl) {
          this.audioEl.pause();
          this.currentTrackId = null;
          return;
        }
        const assetUrl = resolvedUrl;
        let resolvedHref = assetUrl;
        try {
          resolvedHref = new URL(assetUrl, window.location.origin).href;
        } catch {
          resolvedHref = assetUrl;
        }
        const isSameOriginOrLocal =
          assetUrl.startsWith('blob:') ||
          assetUrl.startsWith('data:') ||
          assetUrl.startsWith('/') ||
          resolvedHref.startsWith(window.location.origin);
        if (this.currentTrackId !== track.id || this.audioEl.src !== resolvedHref) {
          this.currentTrackId = track.id;
          this.synthOffsetSec = 0;
          if (isSameOriginOrLocal) {
            this.audioEl.crossOrigin = 'anonymous';
          } else {
            this.audioEl.removeAttribute('crossorigin');
          }
          this.audioEl.src = assetUrl;
          if (!this.mediaSource && isSameOriginOrLocal) {
            try {
              this.mediaSource = this.ctx.createMediaElementSource(this.audioEl);
              this.mediaSource.connect(this.gainNode);
            } catch {
              // Element already connected or cross-origin
            }
          }
        }
        if (this.audioEl.paused) {
          this.audioEl.play().catch(() => {});
        }
      } else {
        // Ambient synthesizer fallback for bundled church atmosphere playlists
        this.audioEl.pause();
        const trackChanged = this.currentTrackId !== track.id;
        if (trackChanged) {
          this.currentTrackId = track.id;
          this.synthOffsetSec = 0;
          this.synthDurationSec = Math.max(30, track.durationSec || 180);
        }
        if (trackChanged || this.synthOscillators.length === 0) {
          this.startAmbientSynth(track.synthPreset || 'warm-pad');
        }
      }
    } else if (state.status === 'paused') {
      this.audioEl.pause();
      this.stopSynth();
    } else {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
      this.synthOffsetSec = 0;
      this.synthStartedAtMs = null;
      this.stopSynth();
      this.currentTrackId = null;
    }
  }

  getProgress(fallbackDurationSec = 180): { positionSec: number; durationSec: number } {
    if (this.audioEl.src && !this.synthActive) {
      const dur = Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0 ? this.audioEl.duration : fallbackDurationSec;
      const pos = Number.isFinite(this.audioEl.currentTime) ? this.audioEl.currentTime : 0;
      return { positionSec: Math.min(dur, Math.max(0, pos)), durationSec: dur };
    }
    const dur = Math.max(1, this.synthDurationSec || fallbackDurationSec);
    const liveDelta = this.synthActive && this.synthStartedAtMs !== null ? (Date.now() - this.synthStartedAtMs) / 1000 : 0;
    const rawPos = this.synthOffsetSec + liveDelta;
    return { positionSec: rawPos % dur, durationSec: dur };
  }

  seekTo(sec: number) {
    const safeSec = Math.max(0, sec);
    if (this.audioEl.src && !this.synthActive) {
      try {
        const dur = Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0 ? this.audioEl.duration : safeSec;
        this.audioEl.currentTime = Math.min(dur, safeSec);
      } catch {
        // ignore before metadata load
      }
      return;
    }
    this.synthOffsetSec = safeSec;
    if (this.synthActive) {
      this.synthStartedAtMs = Date.now();
    }
  }

  getLevelPercent(): number {
    if (!this.analyser || !this.dataArray) return 0;
    this.analyser.getByteFrequencyData(this.dataArray);
    let sum = 0;
    for (let i = 0; i < this.dataArray.length; i++) {
      sum += this.dataArray[i];
    }
    const avg = sum / this.dataArray.length;
    return Math.min(100, Math.round((avg / 180) * 100));
  }

  dispose() {
    this.stopSynth();
    this.audioEl.pause();
    this.audioEl.removeAttribute('src');
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.gainNode = null;
      this.analyser = null;
      this.mediaSource = null;
    }
  }
}

export class DualAudioEngine {
  primary: SingleDeckController;
  secondary: SingleDeckController;

  constructor(onDeckEnded?: (deck: 'primary' | 'secondary') => void) {
    this.primary = new SingleDeckController('primary', () => onDeckEnded?.('primary'));
    this.secondary = new SingleDeckController('secondary', () => onDeckEnded?.('secondary'));
  }

  async enumerateOutputs(): Promise<AudioOutputDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return [{ deviceId: 'default', label: 'Salida Principal del Sistema' }];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId || `output-${idx}`,
          label: d.label || `Dispositivo de Salida ${idx + 1}`,
        }));
      return outputs.length ? outputs : [{ deviceId: 'default', label: 'Salida Principal del Sistema' }];
    } catch {
      return [{ deviceId: 'default', label: 'Salida Principal del Sistema' }];
    }
  }

  dispose() {
    this.primary.dispose();
    this.secondary.dispose();
  }
}
