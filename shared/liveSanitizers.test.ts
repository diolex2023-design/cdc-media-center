import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  extractGoogleDriveFileId,
  isVideoAssetUrl,
  normalizeCloudMediaShareUrl,
  normalizeFactoryBackdropUrl,
  sanitizeAssetUrl,
} from './mediaSanitizers';
import {
  computeTickedTimers,
  createDefaultLiveStateBase,
  sanitizeAudioPatch,
  sanitizeObsStylePatch,
  sanitizeProjectionPatch,
  sanitizeStageProfilePatch,
} from './liveSanitizers';

describe('shared/mediaSanitizers & liveSanitizers', () => {
  it('blocks XSS schemes and private/SSRF URLs while allowing safe relative and https URLs', () => {
    expect(sanitizeAssetUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeAssetUrl('vbscript:msgbox(1)')).toBe('');
    expect(sanitizeAssetUrl('http://127.0.0.1:8080/secret')).toBe('');
    expect(sanitizeAssetUrl('http://169.254.169.254/latest/meta-data')).toBe('');
    expect(sanitizeAssetUrl('http://localhost:3000/uploads/a.jpg')).toBe('');
    expect(sanitizeAssetUrl('/uploads/bg-loop.mp4')).toBe('/uploads/bg-loop.mp4');
    expect(sanitizeAssetUrl('https://cdn.example.com/worship.jpg')).toBe('https://cdn.example.com/worship.jpg');
    expect(sanitizeAssetUrl('data:image/png;base64,iVBORw0KGgo=', true)).toContain('data:image/png;base64,');
    expect(sanitizeAssetUrl('data:video/mp4;codecs="avc1.42E01E";base64,AAAA', true)).toBe(
      'data:video/mp4;codecs="avc1.42E01E";base64,AAAA'
    );
    expect(sanitizeAssetUrl('/cdc-cloud-media/media_123')).toBe('/cdc-cloud-media/media_123');
    expect(sanitizeAssetUrl('/cdc-local-media/media_456')).toBe('/cdc-local-media/media_456');
    expect(sanitizeAssetUrl('data:image/svg+xml;base64,PHN2Zz4=', true)).toBe('');
  });

  it('normalizes legacy factory backdrop URLs to compressed sanctuary backdrops', () => {
    expect(
      normalizeFactoryBackdropUrl('/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif')
    ).toBe(DEFAULT_SANCTUARY_BACKDROP_URL);
    expect(
      normalizeFactoryBackdropUrl('/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif')
    ).toBe(PRESENTATION_SANCTUARY_BACKDROP_URL);
    expect(normalizeFactoryBackdropUrl('/assets/aistudio/Paste_November_30.jfif')).toBe(
      DEFAULT_SANCTUARY_BACKDROP_URL
    );
    expect(normalizeFactoryBackdropUrl('/uploads/custom-video.mp4')).toBe('/uploads/custom-video.mp4');
  });

  it('detects uploaded image and video URLs accurately', () => {
    expect(isVideoAssetUrl('/uploads/ambient.mp4')).toBe(true);
    expect(isVideoAssetUrl('https://firebasestorage.googleapis.com/v0/b/x/o/loop.webm?alt=media')).toBe(true);
    expect(isVideoAssetUrl('data:video/mp4;base64,AAAA')).toBe(true);
    expect(isVideoAssetUrl('/assets/backdrops/sanctuary-1.jpg')).toBe(false);
  });

  it('extracts Google Drive file IDs and normalizes cloud video share URLs', () => {
    expect(
      extractGoogleDriveFileId('https://drive.google.com/file/d/1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123/view?usp=sharing')
    ).toBe('1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123');
    expect(
      extractGoogleDriveFileId('https://drive.google.com/uc?export=view&id=1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123')
    ).toBe('1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123');
    expect(
      extractGoogleDriveFileId('https://drive.google.com/open?id=1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123')
    ).toBe('1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123');
    expect(extractGoogleDriveFileId('https://cdn.example.com/video.mp4')).toBe('');

    expect(
      normalizeCloudMediaShareUrl('https://www.dropbox.com/s/abcdef12345/anuncio.mp4?dl=0')
    ).toBe('https://www.dropbox.com/s/abcdef12345/anuncio.mp4?raw=1');
    expect(
      normalizeCloudMediaShareUrl('https://drive.google.com/file/d/1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123/view?usp=sharing')
    ).toBe('https://drive.google.com/uc?export=download&id=1AbCDefGhIjkLmNoPqRsTuVwXyZ_0123');
  });

  it('sanitizes projection patches including mode, video background type, clamps, and YouTube IDs', () => {
    const longDataVideo = `data:video/mp4;base64,${'A'.repeat(750000)}`;
    const patch = sanitizeProjectionPatch({
      mode: 'clear-text',
      backgroundUrl: '/uploads/clouds.mp4',
      backgroundMediaType: 'video',
      mediaType: 'video',
      mediaUrl: longDataVideo,
      bgDarkness: 140,
      bgBrightness: 3,
      fontSize: 400,
      youtubeId: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      videoVolume: -25,
    });

    expect(patch.mode).toBe('clear_text');
    expect(patch.backgroundUrl).toBe('/uploads/clouds.mp4');
    expect(patch.backgroundMediaType).toBe('video');
    expect(patch.mediaUrl).toBe(longDataVideo);
    expect(patch.bgDarkness).toBe(100);
    expect(patch.bgBrightness).toBe(10);
    expect(patch.fontSize).toBe(200);
    expect(patch.youtubeId).toBe('dQw4w9WgXcQ');
    expect(patch.videoVolume).toBe(0);
  });

  it('sanitizes OBS, audio, and stage patches cleanly', () => {
    const obsPatch = sanitizeObsStylePatch({
      position: 'top-banner',
      bgOpacity: 4,
      fontSize: 8,
    });
    expect(obsPatch.position).toBe('top-banner');
    expect(obsPatch.bgOpacity).toBe(1);
    expect(obsPatch.fontSize).toBe(12);

    const audioPatch = sanitizeAudioPatch({
      status: 'playing',
      volume: 150,
      currentTrack: {
        id: 't1',
        title: 'Pad Suave',
        url: 'javascript:alert(1)',
        synthPreset: 'warm-pad',
      },
    });
    expect(audioPatch.status).toBe('playing');
    expect(audioPatch.volume).toBe(100);
    expect(audioPatch.currentTrack?.url).toBe('');
    expect(audioPatch.currentTrack?.synthPreset).toBe('warm-pad');

    const base = createDefaultLiveStateBase('2026-01-01T00:00:00.000Z');
    const stageNext = sanitizeStageProfilePatch(
      { activeProfile: 'musicos', marqueeSpeedSec: 99, fontSize: 10 },
      base.stage,
      '2026-01-01T00:01:00.000Z'
    );
    expect(stageNext.activeProfile).toBe('musicos');
    expect(stageNext.marqueeSpeedSec).toBe(30);
    expect(stageNext.fontSize).toBe(18);
  });

  it('ticks countdown and countup stage timers deterministically', () => {
    const startedAt = '2026-01-01T00:00:00.000Z';
    const nowMs = Date.parse('2026-01-01T00:00:15.000Z');
    const { timers, changed } = computeTickedTimers(
      [
        {
          id: 'cd',
          label: 'Predica',
          mode: 'countdown',
          durationSec: 60,
          remainingSec: 20,
          running: true,
          startedAt,
          updatedAt: startedAt,
        },
        {
          id: 'cu',
          label: 'Servicio',
          mode: 'countup',
          durationSec: 0,
          remainingSec: 5,
          running: true,
          startedAt,
          updatedAt: startedAt,
        },
      ],
      nowMs
    );

    expect(changed).toBe(true);
    expect(timers[0].remainingSec).toBe(5);
    expect(timers[0].running).toBe(true);
    expect(timers[1].remainingSec).toBe(20);
  });
});
