import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Search, X } from 'lucide-react';
import {
  BibleReferenceOption,
  TOTAL_BIBLE_CHAPTERS,
  formatVerseNumbers,
  parseBibleCitation,
  searchBibleReferenceOptions,
  splitBibleHighlightSegments,
} from '../../../../shared/bibleCatalog';
import {
  BiblePhraseSearchResult,
  BibleVersionCacheStats,
  getAllCachedVersionStats,
  getRememberedBibleVersionCode,
  recordBibleVersionChoice,
  searchBiblePhrasesOffline,
  subscribeBibleCacheUpdates,
} from '../../../services/bibleCache';
import { apiFetch } from '../../../services/api';
import type { ProjectionState } from '../../../../shared/types';

interface LiveBibleQuickPanelProps {
  bibles: { versions: any[]; books: any[]; verses: any[] };
  proj?: ProjectionState | null;
  currentEvent: any;
  active: boolean;
  onProjectVerses: (verses: any[], refBookName: string, ch: number, verCode?: string) => void;
  onAddResourceToEvent: (
    itemType: string,
    referenceId: string,
    title: string,
    subtitle: string,
    payload: Record<string, unknown>
  ) => Promise<void>;
}

export const LiveBibleQuickPanel: React.FC<LiveBibleQuickPanelProps> = ({
  bibles,
  proj,
  currentEvent,
  active,
  onProjectVerses,
  onAddResourceToEvent,
}) => {
  const [quickBibleVersionId, setQuickBibleVersionId] = useState('');
  const [quickBibleQuery, setQuickBibleQuery] = useState('');
  const [quickBibleBookId, setQuickBibleBookId] = useState('');
  const [quickBibleChapter, setQuickBibleChapter] = useState<number>(3);
  const [quickBibleFetchedVerses, setQuickBibleFetchedVerses] = useState<any[]>([]);
  const [quickBibleLoading, setQuickBibleLoading] = useState(false);
  const [quickBibleFeedback, setQuickBibleFeedback] = useState('');
  const [quickBibleStats, setQuickBibleStats] = useState<Record<string, BibleVersionCacheStats>>({});
  const [quickBiblePhraseResults, setQuickBiblePhraseResults] = useState<BiblePhraseSearchResult[]>([]);
  const [quickBibleSearchedChapters, setQuickBibleSearchedChapters] = useState(0);
  const [quickBibleSearchingPhrases, setQuickBibleSearchingPhrases] = useState(false);
  const quickBibleFetchedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!quickBibleVersionId && bibles.versions.length > 0) {
      const remembered = getRememberedBibleVersionCode();
      const matched = remembered
        ? bibles.versions.find((v) => String(v.code).toUpperCase() === remembered)
        : undefined;
      const chosen = matched || bibles.versions[0];
      setQuickBibleVersionId(chosen.id);
      if (chosen.code) recordBibleVersionChoice(chosen.code);
    }
  }, [bibles.versions, quickBibleVersionId]);

  useEffect(() => {
    if (bibles.versions.length === 0) return;
    const codes = bibles.versions.map((v) => v.code).filter(Boolean);
    const refresh = () => {
      getAllCachedVersionStats(codes).then(setQuickBibleStats).catch(() => {});
    };
    refresh();
    return subscribeBibleCacheUpdates(refresh);
  }, [bibles.versions]);

  const quickBibleBooks = bibles.books
    .filter((b) => b.version_id === quickBibleVersionId)
    .sort((a, b) => (a.book_order || 0) - (b.book_order || 0));

  useEffect(() => {
    if (quickBibleBooks.length === 0) return;
    if (quickBibleBooks.some((b) => b.id === quickBibleBookId)) return;
    const prevBook = bibles.books.find((b) => b.id === quickBibleBookId);
    const sameOrder = prevBook
      ? quickBibleBooks.find((b) => b.book_order === prevBook.book_order)
      : quickBibleBooks.find((b) => b.book_order === 43);
    const nextB = sameOrder || quickBibleBooks[0];
    if (nextB) {
      setQuickBibleBookId(nextB.id);
      if (!prevBook && nextB.book_order !== 43) setQuickBibleChapter(1);
    }
  }, [quickBibleBooks, quickBibleBookId, bibles.books]);

  const activeQuickBibleVersion = bibles.versions.find((v) => v.id === quickBibleVersionId);
  const activeQuickBibleBook = quickBibleBooks.find((b) => b.id === quickBibleBookId);

  const loadQuickBibleChapter = async (verId: string, bkId: string, ch: number) => {
    if (!verId || !bkId || ch < 1) return;
    const key = `${verId}:${bkId}:${ch}`;
    if (quickBibleFetchedKeysRef.current.has(key)) return;
    quickBibleFetchedKeysRef.current.add(key);
    setQuickBibleLoading(true);
    try {
      const params = new URLSearchParams({
        versionId: verId,
        bookId: bkId,
        chapter: String(ch),
      });
      const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
      if (Array.isArray(res?.verses) && res.verses.length > 0) {
        setQuickBibleFetchedVerses((prev) => {
          const rest = prev.filter(
            (v) => !(v.version_id === verId && v.book_id === bkId && Number(v.chapter) === Number(ch))
          );
          return [...rest, ...res.verses];
        });
      }
      if (res?.offlineFallback) {
        quickBibleFetchedKeysRef.current.delete(key);
      }
    } catch {
      quickBibleFetchedKeysRef.current.delete(key);
    } finally {
      setQuickBibleLoading(false);
    }
  };

  useEffect(() => {
    if (!active) return;
    if (!quickBibleVersionId || !quickBibleBookId || !activeQuickBibleBook) return;
    const clamped = Math.max(1, Math.min(activeQuickBibleBook.chapters_count || 1, quickBibleChapter));
    if (clamped !== quickBibleChapter) {
      setQuickBibleChapter(clamped);
      return;
    }
    void loadQuickBibleChapter(quickBibleVersionId, quickBibleBookId, clamped);
  }, [active, quickBibleVersionId, quickBibleBookId, quickBibleChapter, activeQuickBibleBook]);

  const parsedQuickCitation = parseBibleCitation(quickBibleQuery);
  const quickReferenceOptions = searchBibleReferenceOptions(quickBibleQuery, 5);
  const activeQuickBibleStats = activeQuickBibleVersion?.code
    ? quickBibleStats[String(activeQuickBibleVersion.code).toUpperCase()]
    : undefined;

  useEffect(() => {
    const trimmed = quickBibleQuery.trim();
    if (!active || trimmed.length < 2 || !activeQuickBibleVersion || !quickBibleVersionId) {
      setQuickBiblePhraseResults([]);
      setQuickBibleSearchedChapters(0);
      setQuickBibleSearchingPhrases(false);
      return;
    }
    let cancelled = false;
    setQuickBibleSearchingPhrases(true);
    const timer = window.setTimeout(async () => {
      try {
        const mergedExtra = [...bibles.verses, ...quickBibleFetchedVerses];
        const res = await searchBiblePhrasesOffline({
          query: trimmed,
          versionCode: activeQuickBibleVersion.code,
          versionId: quickBibleVersionId,
          books: bibles.books,
          extraVerses: mergedExtra,
          maxResults: 20,
        });
        if (!cancelled) {
          setQuickBiblePhraseResults(res.results);
          setQuickBibleSearchedChapters(res.searchedChapters);
        }
      } finally {
        if (!cancelled) setQuickBibleSearchingPhrases(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    active,
    quickBibleQuery,
    activeQuickBibleVersion,
    quickBibleVersionId,
    bibles.books,
    bibles.verses,
    quickBibleFetchedVerses,
    activeQuickBibleStats?.cachedChapters,
  ]);

  const quickBibleChapterVerses = (() => {
    const merged = new Map<string, any>();
    for (const v of bibles.verses) merged.set(v.id, v);
    for (const v of quickBibleFetchedVerses) merged.set(v.id, v);
    return Array.from(merged.values())
      .filter(
        (v) =>
          v.version_id === quickBibleVersionId &&
          v.book_id === quickBibleBookId &&
          Number(v.chapter) === Number(quickBibleChapter)
      )
      .sort((a, b) => Number(a.verse) - Number(b.verse));
  })();

  const matchedQuickVerses = parsedQuickCitation?.verseStart
    ? quickBibleChapterVerses.filter(
        (v) =>
          Number(v.verse) >= parsedQuickCitation.verseStart! &&
          Number(v.verse) <= (parsedQuickCitation.verseEnd || parsedQuickCitation.verseStart!)
      )
    : quickBibleChapterVerses;

  const resolveAndActOnQuickOption = async (opt: BibleReferenceOption, mode: 'open' | 'project' | 'add') => {
    if (!quickBibleVersionId) return;
    const targetBook = quickBibleBooks.find((b) => b.book_order === opt.bookOrder);
    if (!targetBook) return;
    setQuickBibleBookId(targetBook.id);
    setQuickBibleChapter(opt.chapter);
    if (mode === 'open') {
      await loadQuickBibleChapter(quickBibleVersionId, targetBook.id, opt.chapter);
      return;
    }

    let chVerses: any[] = [...bibles.verses, ...quickBibleFetchedVerses]
      .filter(
        (v) =>
          v.version_id === quickBibleVersionId &&
          v.book_id === targetBook.id &&
          Number(v.chapter) === Number(opt.chapter)
      )
      .sort((a, b) => Number(a.verse) - Number(b.verse));

    if (chVerses.length === 0) {
      try {
        const params = new URLSearchParams({
          versionId: quickBibleVersionId,
          bookId: targetBook.id,
          chapter: String(opt.chapter),
        });
        const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
        if (Array.isArray(res?.verses)) chVerses = res.verses;
      } catch {
        // ignore
      }
    }

    const chosen = opt.verseStart
      ? chVerses.filter(
          (v) =>
            Number(v.verse) >= opt.verseStart! && Number(v.verse) <= (opt.verseEnd || opt.verseStart!)
        )
      : chVerses.slice(0, 1);

    if (chosen.length === 0) return;

    if (mode === 'project') {
      onProjectVerses(chosen, targetBook.name, opt.chapter, activeQuickBibleVersion?.code);
    } else if (mode === 'add' && currentEvent) {
      const rangeStr = formatVerseNumbers(chosen.map((v) => Number(v.verse)));
      const title = `${targetBook.name} ${opt.chapter}:${rangeStr}${
        activeQuickBibleVersion?.code ? ` (${activeQuickBibleVersion.code})` : ''
      }`;
      const combinedText = chosen
        .map((v) => (chosen.length > 1 ? `${v.verse} ${v.text}` : v.text))
        .join(' ');
      await onAddResourceToEvent('bible', chosen[0].id, title, combinedText.slice(0, 65), {
        versionId: activeQuickBibleVersion?.id,
        versionCode: activeQuickBibleVersion?.code,
        bookId: targetBook.id,
        bookName: targetBook.name,
        chapter: opt.chapter,
        verse: chosen[0].verse,
        verseEnd: chosen[chosen.length - 1].verse,
        text: combinedText,
        verses: chosen.map((v) => ({ id: v.id, verse: v.verse, text: v.text })),
      });
      setQuickBibleFeedback(`Agregado: ${title}`);
      setTimeout(() => setQuickBibleFeedback(''), 2400);
    }
  };

  const handleQuickBibleSubmit = async (projectNow: boolean) => {
    if (parsedQuickCitation) {
      const targetBook = quickBibleBooks.find((b) => b.book_order === parsedQuickCitation.bookOrder);
      await resolveAndActOnQuickOption(
        {
          id: 'submit',
          kind: 'citation',
          bookOrder: parsedQuickCitation.bookOrder,
          bookName: parsedQuickCitation.bookName,
          shortName: targetBook?.short_name || parsedQuickCitation.bookName,
          testament: targetBook?.testament === 'AT' ? 'AT' : 'NT',
          chaptersCount: targetBook?.chapters_count || 1,
          chapter: parsedQuickCitation.chapter,
          verseStart: parsedQuickCitation.verseStart,
          verseEnd: parsedQuickCitation.verseEnd,
          label: `${parsedQuickCitation.bookName} ${parsedQuickCitation.chapter}`,
        },
        projectNow ? 'project' : 'open'
      );
    } else if (quickReferenceOptions.length > 0) {
      await resolveAndActOnQuickOption(quickReferenceOptions[0], projectNow ? 'project' : 'open');
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-emerald-300 font-semibold inline-flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          {activeQuickBibleStats?.versionCode || activeQuickBibleVersion?.code || 'RVR1960'} · 100% Lista
        </span>
        <span className="text-[10px] text-slate-400 font-mono-tabular">4 versiones · 66 libros</span>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleQuickBibleSubmit(true);
        }}
        className="space-y-2"
      >
        <div className="flex gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={quickBibleQuery}
              onChange={(e) => {
                const val = e.target.value;
                setQuickBibleQuery(val);
                const parsed = parseBibleCitation(val);
                if (parsed) {
                  const bk = quickBibleBooks.find((b) => b.book_order === parsed.bookOrder);
                  if (bk) {
                    setQuickBibleBookId(bk.id);
                    setQuickBibleChapter(parsed.chapter);
                  }
                }
              }}
              placeholder="Buscar cita (Juan 3:16) o frase bíblica..."
              className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-8 pr-7 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
            />
            {quickBibleQuery && (
              <button
                type="button"
                onClick={() => setQuickBibleQuery('')}
                className="absolute right-2 top-2 text-slate-400 hover:text-white"
                title="Limpiar búsqueda"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            value={quickBibleVersionId}
            onChange={(e) => {
              const nextId = e.target.value;
              const nextVer = bibles.versions.find((v) => v.id === nextId);
              if (nextVer?.code) recordBibleVersionChoice(nextVer.code);
              setQuickBibleVersionId(nextId);
            }}
            aria-label="Versión bíblica rápida"
            className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2 py-1.5 text-xs font-semibold text-cyan-300"
          >
            {bibles.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.code}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-12 gap-1.5">
          <select
            value={quickBibleBookId}
            onChange={(e) => {
              const nextB = quickBibleBooks.find((b) => b.id === e.target.value);
              setQuickBibleBookId(e.target.value);
              if (nextB) {
                setQuickBibleChapter((prev) => Math.max(1, Math.min(nextB.chapters_count || 1, prev)));
              }
              setQuickBibleQuery('');
            }}
            aria-label="Libro bíblico rápido"
            className="col-span-8 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white"
          >
            {quickBibleBooks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.book_order}. {b.name}
              </option>
            ))}
          </select>
          <select
            value={quickBibleChapter}
            onChange={(e) => {
              setQuickBibleChapter(Number(e.target.value));
              setQuickBibleQuery('');
            }}
            aria-label="Capítulo bíblico rápido"
            className="col-span-4 rounded-lg border border-[#1E2942] bg-[#070B12] px-2 py-1.5 text-xs text-white font-mono-tabular"
          >
            {Array.from({ length: activeQuickBibleBook?.chapters_count || 1 }, (_, i) => i + 1).map((ch) => (
              <option key={ch} value={ch}>
                Cap. {ch}
              </option>
            ))}
          </select>
        </div>

        {parsedQuickCitation && matchedQuickVerses.length > 0 && (
          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              className="flex-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              Proyectar {parsedQuickCitation.bookName} {parsedQuickCitation.chapter}
              {parsedQuickCitation.verseStart
                ? `:${parsedQuickCitation.verseStart}${
                    parsedQuickCitation.verseEnd && parsedQuickCitation.verseEnd !== parsedQuickCitation.verseStart
                      ? `-${parsedQuickCitation.verseEnd}`
                      : ''
                  }`
                : ''}
            </button>
            {currentEvent && (
              <button
                type="button"
                onClick={() =>
                  void resolveAndActOnQuickOption(
                    {
                      id: 'add-parsed',
                      kind: 'citation',
                      bookOrder: parsedQuickCitation.bookOrder,
                      bookName: parsedQuickCitation.bookName,
                      shortName: activeQuickBibleBook?.short_name || parsedQuickCitation.bookName,
                      testament: activeQuickBibleBook?.testament === 'AT' ? 'AT' : 'NT',
                      chaptersCount: activeQuickBibleBook?.chapters_count || 1,
                      chapter: parsedQuickCitation.chapter,
                      verseStart: parsedQuickCitation.verseStart,
                      verseEnd: parsedQuickCitation.verseEnd,
                      label: `${parsedQuickCitation.bookName} ${parsedQuickCitation.chapter}`,
                    },
                    'add'
                  )
                }
                className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:border-cyan-500/40 whitespace-nowrap"
              >
                + Escaleta
              </button>
            )}
          </div>
        )}
      </form>

      {quickBibleFeedback && <div className="text-[11px] text-emerald-300 font-medium">{quickBibleFeedback}</div>}

      {quickBibleQuery.trim().length > 0 && (
        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
          {quickReferenceOptions.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">Citas y libros</div>
              {quickReferenceOptions.map((opt) => (
                <div
                  key={opt.id}
                  className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => void resolveAndActOnQuickOption(opt, 'open')}
                    className="text-left min-w-0 flex-1"
                  >
                    <div className="text-xs font-semibold text-white truncate">{opt.label}</div>
                    <div className="text-[10px] text-slate-400">
                      {opt.testament} · Cap. {opt.chapter} de {opt.chaptersCount}
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void resolveAndActOnQuickOption(opt, 'project')}
                      className="rounded px-2 py-0.5 text-[10px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                    >
                      Proyectar
                    </button>
                    {currentEvent && (
                      <button
                        type="button"
                        onClick={() => void resolveAndActOnQuickOption(opt, 'add')}
                        className="rounded px-1.5 py-0.5 text-[10px] border border-[#1E2942] text-cyan-300"
                      >
                        +
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {quickBibleQuery.trim().length >= 2 && (
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                {quickBibleSearchingPhrases && <Loader2 className="w-3 h-3 animate-spin" />}
                Frase ({quickBiblePhraseResults.length} · {quickBibleSearchedChapters}/{TOTAL_BIBLE_CHAPTERS} cap.)
              </div>
              {quickBiblePhraseResults.length === 0 && !quickBibleSearchingPhrases ? (
                <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-2.5 text-[11px] text-slate-400">
                  Sin coincidencias de frase en {activeQuickBibleVersion?.code}.
                </div>
              ) : (
                quickBiblePhraseResults.map((res) => (
                  <div key={res.id} className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular text-[11px] font-bold text-cyan-300">
                        {res.bookName} {res.chapter}:{res.verse} ({res.versionCode})
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onProjectVerses(
                              [{ id: res.id, verse: res.verse, text: res.text }],
                              res.bookName,
                              res.chapter,
                              res.versionCode
                            )
                          }
                          className="rounded px-2 py-0.5 text-[10px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                        >
                          Proyectar
                        </button>
                        {currentEvent && (
                          <button
                            type="button"
                            onClick={async () => {
                              const title = `${res.bookName} ${res.chapter}:${res.verse} (${res.versionCode})`;
                              await onAddResourceToEvent('bible', res.id, title, res.text.slice(0, 65), {
                                versionId: res.versionId,
                                versionCode: res.versionCode,
                                bookId: res.bookId,
                                bookName: res.bookName,
                                chapter: res.chapter,
                                verse: res.verse,
                                verseEnd: res.verse,
                                text: res.text,
                                verses: [{ id: res.id, verse: res.verse, text: res.text }],
                              });
                              setQuickBibleFeedback(`Agregado: ${title}`);
                              setTimeout(() => setQuickBibleFeedback(''), 2400);
                            }}
                            className="rounded px-1.5 py-0.5 text-[10px] border border-[#1E2942] text-cyan-300"
                          >
                            +
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      {splitBibleHighlightSegments(res.text, quickBibleQuery).map((seg, idx) =>
                        seg.highlighted ? (
                          <mark key={idx} className="rounded bg-amber-400/25 px-0.5 text-amber-200 font-semibold">
                            {seg.text}
                          </mark>
                        ) : (
                          <React.Fragment key={idx}>{seg.text}</React.Fragment>
                        )
                      )}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {(!quickBibleQuery.trim() || parsedQuickCitation) && (
        <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
          {quickBibleLoading && quickBibleChapterVerses.length === 0 ? (
            <div className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3 text-xs text-slate-300 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
              Cargando {activeQuickBibleBook?.name} {quickBibleChapter}...
            </div>
          ) : matchedQuickVerses.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-3 text-xs text-slate-400 flex items-center justify-between gap-2">
              <span>Sin versículos disponibles para esta selección.</span>
              {quickBibleVersionId && quickBibleBookId && (
                <button
                  type="button"
                  onClick={() => {
                    quickBibleFetchedKeysRef.current.delete(
                      `${quickBibleVersionId}:${quickBibleBookId}:${quickBibleChapter}`
                    );
                    void loadQuickBibleChapter(quickBibleVersionId, quickBibleBookId, quickBibleChapter);
                  }}
                  className="text-cyan-300 hover:underline font-medium"
                >
                  Reintentar
                </button>
              )}
            </div>
          ) : (
            matchedQuickVerses.map((v) => {
              const isLive = proj?.mode === 'live' && proj?.itemType === 'bible' && proj?.itemId === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() =>
                    onProjectVerses(
                      [v],
                      activeQuickBibleBook?.name || '',
                      quickBibleChapter,
                      activeQuickBibleVersion?.code
                    )
                  }
                  className={`w-full text-left rounded-lg border px-2.5 py-2 transition-colors ${
                    isLive
                      ? 'border-emerald-500 bg-emerald-500/12'
                      : 'border-[#1E2942] bg-[#070B12] hover:border-cyan-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-0.5">
                    <span
                      className={`font-mono-tabular text-[11px] font-bold ${
                        isLive ? 'text-emerald-300' : 'text-cyan-300'
                      }`}
                    >
                      {activeQuickBibleBook?.name} {quickBibleChapter}:{v.verse} ({activeQuickBibleVersion?.code})
                    </span>
                    {isLive ? (
                      <span className="rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                        AL AIRE
                      </span>
                    ) : (
                      <span className="text-[10px] text-cyan-300">Proyectar</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{v.text}</p>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
