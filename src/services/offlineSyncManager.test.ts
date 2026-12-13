import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OFFLINE_CATEGORIES,
  collectOfflineMediaDownloadTargets,
  extractVirtualBlobId,
  isMediaTargetCached,
} from './offlineSyncManager';

describe('offlineSyncManager helpers', () => {
  it('collects, classifies, and deduplicates media, songs, presentations, and playlists', () => {
    const targets = collectOfflineMediaDownloadTargets({
      media: [
        { id: 'img1', title: 'Fondo 1', media_type: 'image', url: '/uploads/bg1.jpg' },
        { id: 'ann1', title: 'Anuncio Video', media_type: 'video', category: 'announcement', url: '/uploads/promo.mp4' },
        { id: 'ann2', title: 'Anuncio Imagen', media_type: 'image', category: 'announcement', url: '/uploads/promo.png' },
        { id: 'yt1', title: 'YouTube', media_type: 'youtube', url: 'https://www.youtube.com/watch?v=123' },
        { id: 'aud1', title: 'Pista 1', media_type: 'audio', url: '/cdc-cloud-media/aud1' },
      ],
      songs: [
        { id: 's1', title: 'Canto', background_url: '/uploads/bg1.jpg' }, // duplicate of img1
        { id: 's2', title: 'Canto Video', background_url: 'https://cdn.example.com/loop.webm?v=2' },
        { id: 's3', title: 'Inline Data', background_url: 'data:image/png;base64,AAAA' },
      ],
      presentations: [
        {
          id: 'p1',
          title: 'Sermon',
          slides: [
            { id: 'sl1', background_url: '/uploads/slide-bg.webp', slide_image_url: '/uploads/slide-1.png' },
          ],
        },
      ],
      audioPlaylists: [
        { id: 'pl1', name: 'Adoracion', items: [{ id: 'tr1', title: 'Track', url: '/uploads/track.mp3' }] },
      ],
      selectedCategories: { ...DEFAULT_OFFLINE_CATEGORIES },
    });

    expect(targets.map((t) => `${t.category}:${t.url}`)).toEqual([
      'images_announcements:/uploads/bg1.jpg',
      'videos:/uploads/promo.mp4',
      'images_announcements:/uploads/promo.png',
      'audio:/cdc-cloud-media/aud1',
      'videos:https://cdn.example.com/loop.webm?v=2',
      'images_announcements:/uploads/slide-bg.webp',
      'images_announcements:/uploads/slide-1.png',
      'audio:/uploads/track.mp3',
    ]);
  });

  it('respects unchecked categories such as videos', () => {
    const targets = collectOfflineMediaDownloadTargets({
      media: [
        { id: 'img1', title: 'Img', media_type: 'image', url: '/uploads/bg1.jpg' },
        { id: 'vid1', title: 'Vid', media_type: 'video', url: '/uploads/video.mp4' },
      ],
      selectedCategories: {
        ...DEFAULT_OFFLINE_CATEGORIES,
        videos: false,
      },
    });

    expect(targets).toHaveLength(1);
    expect(targets[0].category).toBe('images_announcements');
  });

  it('matches cached items by id, canonical url, or virtual media id', () => {
    const cachedIds = new Set(['media_abc']);
    const cachedUrls = new Set(['/uploads/a.png']);

    expect(extractVirtualBlobId('/cdc-cloud-media/media_abc')).toBe('media_abc');
    expect(
      isMediaTargetCached({ id: 'other', url: '/cdc-cloud-media/media_abc' }, cachedIds, cachedUrls)
    ).toBe(true);
    expect(
      isMediaTargetCached({ id: 'x', url: '/uploads/a.png' }, cachedIds, cachedUrls)
    ).toBe(true);
    expect(
      isMediaTargetCached({ id: 'y', url: '/uploads/missing.png' }, cachedIds, cachedUrls)
    ).toBe(false);
  });
});
