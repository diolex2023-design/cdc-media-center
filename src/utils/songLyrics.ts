export interface EditableSongSection {
  section_type: string;
  label: string;
  lyrics: string;
  chords: string;
}

export function sectionsToPlainText(sections: EditableSongSection[]): string {
  if (!sections || sections.length === 0) return '';
  return sections
    .map((sec) => {
      const label = (sec.label || '').trim();
      const lyrics = (sec.lyrics || '').trim();
      return label ? `[${label}]\n${lyrics}` : lyrics;
    })
    .filter(Boolean)
    .join('\n\n');
}

function inferSectionType(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes('coro') && lower.includes('pre')) return 'precoro';
  if (lower.includes('coro')) return 'coro';
  if (lower.includes('puente') || lower.includes('bridge')) return 'puente';
  if (lower.includes('intro')) return 'intro';
  if (lower.includes('final') || lower.includes('outro')) return 'outro';
  return 'verso';
}

export function plainTextToSections(
  text: string,
  previousSections: EditableSongSection[] = []
): EditableSongSection[] {
  const blocks = text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return [{ section_type: 'verso', label: 'Estrofa 1', lyrics: '', chords: '' }];
  }

  return blocks.map((block, idx) => {
    const lines = block.split('\n');
    let label = `Estrofa ${idx + 1}`;
    let lyricsLines = lines;

    const firstLine = lines[0].trim();
    const bracketMatch = firstLine.match(/^\[(.+?)\]$/);
    if (bracketMatch && lines.length > 1) {
      label = bracketMatch[1].trim();
      lyricsLines = lines.slice(1);
    } else if (/^(verso|coro|precoro|pre-coro|puente|intro|outro|final)(\s+\d+)?:?$/i.test(firstLine) && lines.length > 1) {
      label = firstLine.replace(/:$/, '');
      lyricsLines = lines.slice(1);
    }

    const prev = previousSections[idx];
    return {
      section_type: inferSectionType(label),
      label,
      lyrics: lyricsLines.join('\n').trim(),
      chords: prev?.chords || '',
    };
  });
}

export interface ChunkedSongSlide {
  sectionIndex: number;
  label: string;
  lyrics: string;
  chords: string;
}

export function chunkSongSections(
  sections: Array<{ label?: string; lyrics?: string; chords?: string }>,
  splitMode: 'full' | '1-line' | '2-lines' | '4-lines' = 'full'
): ChunkedSongSlide[] {
  if (!Array.isArray(sections) || sections.length === 0) return [];
  const maxLines =
    splitMode === '1-line' ? 1 : splitMode === '2-lines' ? 2 : splitMode === '4-lines' ? 4 : 0;

  const result: ChunkedSongSlide[] = [];
  sections.forEach((sec, sIdx) => {
    const rawLyrics = String(sec.lyrics || '').trim();
    const baseLabel = String(sec.label || `Estrofa ${sIdx + 1}`).trim();
    const chords = String(sec.chords || '');
    if (!maxLines || !rawLyrics) {
      result.push({
        sectionIndex: sIdx,
        label: baseLabel,
        lyrics: rawLyrics,
        chords,
      });
      return;
    }

    const lines = rawLyrics
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length <= maxLines) {
      result.push({
        sectionIndex: sIdx,
        label: baseLabel,
        lyrics: lines.join('\n'),
        chords,
      });
      return;
    }

    const totalParts = Math.ceil(lines.length / maxLines);
    for (let i = 0; i < lines.length; i += maxLines) {
      const partIdx = Math.floor(i / maxLines) + 1;
      result.push({
        sectionIndex: sIdx,
        label: `${baseLabel} (${partIdx}/${totalParts})`,
        lyrics: lines.slice(i, i + maxLines).join('\n'),
        chords,
      });
    }
  });

  return result;
}
