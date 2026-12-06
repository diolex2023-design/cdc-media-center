import type { ObsStyleConfig, ProjectionState } from '../../shared/types';

export function shouldShowObsOverlay(
  projection: ProjectionState | null | undefined,
  obsVisible: boolean
): boolean {
  if (!obsVisible || !projection) return false;
  if (
    projection.mode === 'blackout' ||
    projection.mode === 'clear_text' ||
    projection.mode === 'idle' ||
    projection.mode === 'logo'
  ) {
    return false;
  }
  if (!projection.content || !projection.content.trim()) {
    return false;
  }
  // Only show OBS subtitles for songs (lyrics) and bible verses — never for images, videos, presentations (slide), or youtube
  return projection.itemType === 'song' || projection.itemType === 'bible';
}

export function formatObsLines(
  rawText: string,
  lineMode: ObsStyleConfig['lineMode'] = '2-lines'
): string {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) return '';

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lineMode !== '2-lines') {
    return lines.join('\n');
  }

  if (lines.length <= 2) {
    return lines.join('\n');
  }

  const splitAt = Math.ceil(lines.length / 2);
  const firstLine = lines.slice(0, splitAt).join(' ');
  const secondLine = lines.slice(splitAt).join(' ');
  return `${firstLine}\n${secondLine}`;
}

export function getObsBiblicalReference(
  projection: Pick<ProjectionState, 'itemType' | 'reference' | 'title'> | null | undefined,
  showReference: boolean
): string {
  if (!showReference || !projection) return '';
  if (projection.itemType !== 'bible') return '';
  return projection.reference || projection.title || '';
}

export function getObsFontWeightCss(weight?: ObsStyleConfig['fontWeight']): number {
  switch (weight) {
    case 'normal':
      return 400;
    case 'semibold':
      return 600;
    case 'extrabold':
      return 800;
    case 'bold':
    default:
      return 700;
  }
}
