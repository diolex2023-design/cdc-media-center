import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, CheckSquare, Loader2, Plus, Search, Square } from 'lucide-react';
import { apiFetch } from '../services/api';
import { formatVerseNumbers, parseBibleCitation } from '../../shared/bibleCatalog';

export interface BibleData {
  versions: any[];
  books: any[];
  verses: any[];
}

interface BibleResourcePickerProps {
  bibles: BibleData;
  onAddBibleItem: (
    itemType: string,
    referenceId: string,
    title: string,
    subtitle: string,
    payload: Record<string, unknown>
  ) => Promise<void> | void;
  onVerseCreated?: () => Promise<void> | void;
  accent?: 'amber' | 'cyan';
}

export const BibleResourcePicker: React.FC<BibleResourcePickerProps> = ({
  bibles,
  onAddBibleItem,
  onVerseCreated,
  accent = 'amber',
}) => {
  const [versionId, setVersionId] = useState('');
  const [bookId, setBookId] = useState('');
  const [chapter, setChapter] = useState<number>(3);
  const [verseFilter, setVerseFilter] = useState<string>('all');
  const [selectedVerseNums, setSelectedVerseNums] = useState<number[]>([]);
  const [addedFeedback, setAddedFeedback] = useState('');
  const [quickCitation, setQuickCitation] = useState('');

  // On-demand chapter fetching & local merge
  const [localFetchedVerses, setLocalFetchedVerses] = useState<any[]>([]);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const fetchedKeysRef = useRef<Set<string>>(new Set());
  const pendingSelectionRef = useRef<{
    bookOrder: number;
    chapter: number;
    verseStart?: number;
    verseEnd?: number;
  } | null>(null);

  // Quick-add verse when needed
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [newVerseNum, setNewVerseNum] = useState<number>(1);
  const [newVerseText, setNewVerseText] = useState('');
  const [savingVerse, setSavingVerse] = useState(false);

  // Merge prop bibles.verses + locally fetched chapters
  const allVerses = useMemo(() => {
    if (localFetchedVerses.length === 0) return bibles.verses;
    const byId = new Map<string, any>();
    for (const v of bibles.verses) byId.set(v.id, v);
    for (const v of localFetchedVerses) byId.set(v.id, v);
    return Array.from(byId.values());
  }, [bibles.verses, localFetchedVerses]);

  // Initialize default version
  useEffect(() => {
    if (!versionId && bibles.versions.length > 0) {
      setVersionId(bibles.versions[0].id);
    }
  }, [bibles.versions, versionId]);

  const versionBooks = useMemo(
    () =>
      bibles.books
        .filter((b) => b.version_id === versionId)
        .sort((a, b) => (a.book_order || 0) - (b.book_order || 0)),
    [bibles.books, versionId]
  );

  // When version changes or books load, ensure a valid book is selected (prefer same book_order or Juan)
  useEffect(() => {
    if (versionBooks.length === 0) return;
    if (versionBooks.some((b) => b.id === bookId)) return;

    const prevBook = bibles.books.find((b) => b.id === bookId);
    if (prevBook) {
      const sameBook = versionBooks.find(
        (b) => b.book_order === prevBook.book_order || b.name === prevBook.name
      );
      if (sameBook) {
        setBookId(sameBook.id);
        return;
      }
    }

    const juan = versionBooks.find((b) => b.book_order === 43);
    const firstWithVerses = versionBooks.find((b) =>
      allVerses.some((v) => v.version_id === versionId && v.book_id === b.id)
    );
    const initial = juan || firstWithVerses || versionBooks[0];
    setBookId(initial.id);
    if (!prevBook && initial.book_order !== 43) {
      setChapter(1);
    }
  }, [versionBooks, bookId, bibles.books, allVerses, versionId]);

  const activeVersion = useMemo(
    () => bibles.versions.find((v) => v.id === versionId),
    [bibles.versions, versionId]
  );

  const activeBook = useMemo(
    () => versionBooks.find((b) => b.id === bookId),
    [versionBooks, bookId]
  );

  const fetchChapter = useCallback(
    async (targetVerId: string, targetBookId: string, targetCh: number) => {
      const key = `${targetVerId}:${targetBookId}:${targetCh}`;
      if (fetchedKeysRef.current.has(key)) return;
      fetchedKeysRef.current.add(key);
      setLoadingChapter(true);
      try {
        const params = new URLSearchParams({
          versionId: targetVerId,
          bookId: targetBookId,
          chapter: String(targetCh),
        });
        const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
        if (Array.isArray(res?.verses) && res.verses.length > 0) {
          setLocalFetchedVerses((prev) => {
            const remaining = prev.filter(
              (v) =>
                !(
                  v.version_id === targetVerId &&
                  v.book_id === targetBookId &&
                  Number(v.chapter) === Number(targetCh)
                )
            );
            return [...remaining, ...res.verses];
          });
          if (res.fetched && onVerseCreated) {
            onVerseCreated();
          }
        }
        if (res?.offlineFallback) {
          fetchedKeysRef.current.delete(key);
        }
      } catch {
        fetchedKeysRef.current.delete(key);
      } finally {
        setLoadingChapter(false);
      }
    },
    [onVerseCreated]
  );

  // Auto-load chapter on selection change
  useEffect(() => {
    if (!versionId || !bookId || !activeBook || activeBook.version_id !== versionId) return;
    const clampedCh = Math.max(1, Math.min(activeBook.chapters_count || 1, chapter));
    if (clampedCh !== chapter) {
      setChapter(clampedCh);
      return;
    }
    fetchChapter(versionId, bookId, clampedCh);
  }, [versionId, bookId, chapter, activeBook, fetchChapter]);

  // Chapters that have stored verses for this book
  const chapterCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const v of allVerses) {
      if (v.version_id === versionId && v.book_id === bookId) {
        map.set(Number(v.chapter), (map.get(Number(v.chapter)) || 0) + 1);
      }
    }
    return map;
  }, [allVerses, versionId, bookId]);

  const chapterList = useMemo(() => {
    const maxCh = activeBook?.chapters_count || 1;
    const list: number[] = [];
    for (let i = 1; i <= maxCh; i++) list.push(i);
    return list;
  }, [activeBook]);

  const chapterVerses = useMemo(
    () =>
      allVerses
        .filter((v) => v.version_id === versionId && v.book_id === bookId && Number(v.chapter) === Number(chapter))
        .sort((a, b) => a.verse - b.verse),
    [allVerses, versionId, bookId, chapter]
  );

  // Apply pending citation selection once chapter arrives
  useEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending || !activeBook) return;
    if (activeBook.book_order !== pending.bookOrder || Number(chapter) !== Number(pending.chapter)) return;
    if (chapterVerses.length === 0) return;

    if (pending.verseStart) {
      const start = pending.verseStart;
      const end = pending.verseEnd || pending.verseStart;
      const matchedNums = chapterVerses
        .filter((v) => v.verse >= start && v.verse <= end)
        .map((v) => Number(v.verse));
      if (matchedNums.length > 0) {
        setSelectedVerseNums(matchedNums);
        setVerseFilter(matchedNums.length === 1 ? String(matchedNums[0]) : 'all');
      }
    }
    pendingSelectionRef.current = null;
  }, [activeBook, chapter, chapterVerses]);

  const displayedVerses = useMemo(
    () =>
      verseFilter === 'all'
        ? chapterVerses
        : chapterVerses.filter((v) => String(v.verse) === verseFilter),
    [chapterVerses, verseFilter]
  );

  const selectedVerses = useMemo(
    () =>
      chapterVerses
        .filter((v) => selectedVerseNums.includes(Number(v.verse)))
        .sort((a, b) => a.verse - b.verse),
    [chapterVerses, selectedVerseNums]
  );

  const parsedQuickCitation = useMemo(() => parseBibleCitation(quickCitation), [quickCitation]);

  const handleQuickJump = (cit: NonNullable<typeof parsedQuickCitation>) => {
    const targetBook = versionBooks.find((b) => b.book_order === cit.bookOrder);
    if (!targetBook) return;
    pendingSelectionRef.current = {
      bookOrder: cit.bookOrder,
      chapter: cit.chapter,
      verseStart: cit.verseStart,
      verseEnd: cit.verseEnd,
    };
    setBookId(targetBook.id);
    setChapter(cit.chapter);
    setVerseFilter('all');
    setSelectedVerseNums(
      cit.verseStart
        ? Array.from(
            { length: Math.max(1, (cit.verseEnd || cit.verseStart) - cit.verseStart + 1) },
            (_, idx) => cit.verseStart! + idx
          )
        : []
    );
    setQuickCitation('');
  };

  const handleVersionChange = (nextVerId: string) => {
    const currentOrder = activeBook?.book_order;
    const nextBooks = bibles.books.filter((b) => b.version_id === nextVerId);
    const matching =
      (currentOrder ? nextBooks.find((b) => b.book_order === currentOrder) : undefined) ||
      (activeBook ? nextBooks.find((b) => b.name === activeBook.name) : undefined) ||
      nextBooks[0];

    setVersionId(nextVerId);
    if (matching) {
      setBookId(matching.id);
      setChapter((prev) => Math.max(1, Math.min(matching.chapters_count || 1, prev)));
    }
    setVerseFilter('all');
    setShowQuickAdd(false);
  };

  const toggleVerse = (verseNum: number) => {
    setSelectedVerseNums((prev) =>
      prev.includes(verseNum) ? prev.filter((x) => x !== verseNum) : [...prev, verseNum]
    );
  };

  const handleSelectAll = () => {
    setSelectedVerseNums(chapterVerses.map((v) => Number(v.verse)));
  };

  const handleClearSelection = () => {
    setSelectedVerseNums([]);
  };

  const referenceLabel = useMemo(() => {
    if (!activeBook || selectedVerses.length === 0) return '';
    const rangeStr = formatVerseNumbers(selectedVerses.map((v) => v.verse));
    return `${activeBook.name} ${chapter}:${rangeStr}${activeVersion?.code ? ` (${activeVersion.code})` : ''}`;
  }, [activeBook, activeVersion, chapter, selectedVerses]);

  const handleAddSelected = async () => {
    if (!activeBook || selectedVerses.length === 0) return;
    const rangeStr = formatVerseNumbers(selectedVerses.map((v) => v.verse));
    const refTitle = `${activeBook.name} ${chapter}:${rangeStr}${activeVersion?.code ? ` (${activeVersion.code})` : ''}`;
    const combinedText = selectedVerses
      .map((v) => (selectedVerses.length > 1 ? `${v.verse} ${v.text}` : v.text))
      .join(' ');
    const subtitle =
      selectedVerses.length > 1
        ? `${selectedVerses.length} versículos · ${selectedVerses[0].text.slice(0, 50)}`
        : selectedVerses[0].text.slice(0, 65);

    await onAddBibleItem('bible', selectedVerses[0].id, refTitle, subtitle, {
      versionId: activeVersion?.id,
      versionCode: activeVersion?.code,
      bookId: activeBook.id,
      bookName: activeBook.name,
      chapter,
      verse: selectedVerses[0].verse,
      verseEnd: selectedVerses[selectedVerses.length - 1].verse,
      text: combinedText,
      verses: selectedVerses.map((v) => ({ id: v.id, verse: v.verse, text: v.text })),
    });

    setAddedFeedback(refTitle);
    setSelectedVerseNums([]);
    setTimeout(() => setAddedFeedback(''), 2500);
  };

  const handleCreateVerse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionId || !bookId || !newVerseText.trim()) return;
    setSavingVerse(true);
    try {
      await apiFetch('/api/bibles/verses', {
        method: 'POST',
        body: JSON.stringify({
          version_id: versionId,
          book_id: bookId,
          chapter,
          verse: newVerseNum,
          text: newVerseText.trim(),
        }),
      });
      const addedNum = newVerseNum;
      setNewVerseText('');
      setNewVerseNum((n) => n + 1);
      setShowQuickAdd(false);
      fetchedKeysRef.current.delete(`${versionId}:${bookId}:${chapter}`);
      await fetchChapter(versionId, bookId, chapter);
      if (onVerseCreated) await onVerseCreated();
      setSelectedVerseNums((prev) => (prev.includes(addedNum) ? prev : [...prev, addedNum]));
    } finally {
      setSavingVerse(false);
    }
  };

  const btnPrimary = 'bg-cyan-500 text-slate-950 hover:bg-cyan-400';

  const activeBorder = 'border-cyan-500 bg-cyan-500/15 text-white';

  return (
    <div className="space-y-3">
      {/* Compact citation quick-jump */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={quickCitation}
            onChange={(e) => setQuickCitation(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && parsedQuickCitation) {
                e.preventDefault();
                handleQuickJump(parsedQuickCitation);
              }
            }}
            placeholder="Salto rápido a cita (ej. Juan 3:16, Sal 23:1-6, Rom 8:28)..."
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-8 pr-3 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
          />
        </div>
        {parsedQuickCitation && (
          <button
            type="button"
            onClick={() => handleQuickJump(parsedQuickCitation)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${btnPrimary}`}
          >
            Ir a {parsedQuickCitation.bookName} {parsedQuickCitation.chapter}
            {parsedQuickCitation.verseStart
              ? `:${parsedQuickCitation.verseStart}${
                  parsedQuickCitation.verseEnd && parsedQuickCitation.verseEnd !== parsedQuickCitation.verseStart
                    ? `-${parsedQuickCitation.verseEnd}`
                    : ''
                }`
              : ''}
          </button>
        )}
      </div>

      {/* 1. Cascading Selectors: Versión -> Libro -> Capítulo -> Versículos */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-slate-400">1. Versión</label>
          <select
            value={versionId}
            onChange={(e) => handleVersionChange(e.target.value)}
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 text-xs text-white"
          >
            {bibles.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.code} — {v.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-slate-400">2. Libro</label>
          <select
            value={bookId}
            onChange={(e) => {
              const nextId = e.target.value;
              const nextB = versionBooks.find((b) => b.id === nextId);
              setBookId(nextId);
              if (nextB) {
                setChapter((prev) => (prev >= 1 && prev <= (nextB.chapters_count || 1) ? prev : 1));
              }
              setSelectedVerseNums([]);
              setVerseFilter('all');
              setShowQuickAdd(false);
            }}
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 text-xs text-white"
          >
            {versionBooks.map((b) => {
              const count = allVerses.filter((v) => v.version_id === versionId && v.book_id === b.id).length;
              return (
                <option key={b.id} value={b.id}>
                  {b.book_order}. {b.name}
                  {count > 0 ? ` (${count} v.)` : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-slate-400">3. Capítulo</label>
          <select
            value={chapter}
            onChange={(e) => {
              setChapter(Number(e.target.value));
              setSelectedVerseNums([]);
              setVerseFilter('all');
              setShowQuickAdd(false);
            }}
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 text-xs text-white font-mono-tabular"
          >
            {chapterList.map((ch) => {
              const count = chapterCounts.get(ch) || 0;
              return (
                <option key={ch} value={ch}>
                  Capítulo {ch}
                  {count > 0 ? ` (${count} v.)` : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-slate-400">4. Versículos</label>
          <select
            value={verseFilter}
            onChange={(e) => {
              const val = e.target.value;
              setVerseFilter(val);
              if (val !== 'all') {
                const vNum = Number(val);
                if (Number.isFinite(vNum) && !selectedVerseNums.includes(vNum)) {
                  setSelectedVerseNums((prev) => [...prev, vNum]);
                }
              }
            }}
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 text-xs text-white font-mono-tabular"
          >
            <option value="all">Todos ({chapterVerses.length} disp.)</option>
            {chapterVerses.map((v) => (
              <option key={v.id} value={String(v.verse)}>
                Versículo {v.verse}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 2. Verses Selection Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          {loadingChapter ? (
            <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
          ) : (
            <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
          )}
          <span>
            4. Selecciona uno o más versículos de{' '}
            <strong className="text-white">
              {activeBook?.name || ''} {chapter} ({activeVersion?.code || ''})
            </strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          {chapterVerses.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleSelectAll}
                className="text-[11px] text-cyan-300 hover:text-cyan-200 font-medium"
              >
                Seleccionar todos
              </button>
              {selectedVerseNums.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  Limpiar
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setNewVerseNum(chapterVerses.length > 0 ? chapterVerses[chapterVerses.length - 1].verse + 1 : 1);
              setShowQuickAdd((v) => !v);
            }}
            className="text-[11px] text-slate-400 hover:text-white underline"
          >
            {showQuickAdd ? 'Cancelar' : '+ Cargar versículo'}
          </button>
        </div>
      </div>

      {/* Optional Quick-Add Verse Form */}
      {showQuickAdd && (
        <form
          onSubmit={handleCreateVerse}
          className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3 space-y-2"
        >
          <div className="text-[11px] font-semibold text-cyan-300">
            Guardar versículo en {activeBook?.name} {chapter} ({activeVersion?.code})
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="number"
              min={1}
              max={200}
              required
              value={newVerseNum}
              onChange={(e) => setNewVerseNum(Number(e.target.value))}
              placeholder="Vers."
              className="w-20 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white font-mono-tabular"
            />
            <input
              type="text"
              required
              value={newVerseText}
              onChange={(e) => setNewVerseText(e.target.value)}
              placeholder="Texto completo del versículo..."
              className="flex-1 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
            />
            <button
              type="submit"
              disabled={savingVerse}
              className="px-3 py-1.5 rounded-md bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 disabled:opacity-50"
            >
              {savingVerse ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        </form>
      )}

      {/* 3. Multi-select Verses List */}
      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
        {loadingChapter && chapterVerses.length === 0 ? (
          <div className="rounded-lg border border-[#1E2942] bg-[#070B12] p-4 text-xs text-slate-300 flex items-center gap-2">
            <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
            Descargando {activeBook?.name} {chapter} ({activeVersion?.code})...
          </div>
        ) : chapterVerses.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-4 text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>
              Este capítulo no tiene versículos cargados todavía en caché local.
            </span>
            <button
              type="button"
              onClick={() => setShowQuickAdd(true)}
              className="px-2.5 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 font-semibold"
            >
              + Agregar versículo a Cap. {chapter}
            </button>
          </div>
        ) : (
          displayedVerses.map((v) => {
            const isSelected = selectedVerseNums.includes(Number(v.verse));
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => toggleVerse(Number(v.verse))}
                className={`w-full text-left rounded-lg border px-3 py-2 flex items-start gap-2.5 transition-colors ${
                  isSelected
                    ? activeBorder
                    : 'border-[#1E2942] bg-[#070B12] text-slate-200 hover:border-cyan-500/40'
                }`}
              >
                {isSelected ? (
                  <CheckSquare className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                ) : (
                  <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <span className="font-mono-tabular text-xs font-bold text-cyan-300 mr-2">
                    v. {v.verse}
                  </span>
                  <span className="text-xs leading-relaxed">{v.text}</span>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* 4. Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2.5">
        <div className="min-w-0 text-xs">
          {selectedVerses.length > 0 ? (
            <div className="text-white font-semibold truncate">
              {referenceLabel}{' '}
              <span className="text-slate-400 font-normal font-mono-tabular">
                · {selectedVerses.length} {selectedVerses.length === 1 ? 'versículo' : 'versículos'}
              </span>
            </div>
          ) : addedFeedback ? (
            <div className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
              <Check className="w-3.5 h-3.5" />
              Agregado: {addedFeedback}
            </div>
          ) : (
            <span className="text-slate-400">Marca uno o más versículos para añadirlos al evento.</span>
          )}
        </div>
        <button
          type="button"
          disabled={selectedVerses.length === 0}
          onClick={handleAddSelected}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40 whitespace-nowrap ${btnPrimary}`}
        >
          <Plus className="w-3.5 h-3.5" />
          Agregar {selectedVerses.length > 1 ? `${selectedVerses.length} versículos` : 'versículo'}
        </button>
      </div>
    </div>
  );
};
