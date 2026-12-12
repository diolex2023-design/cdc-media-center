import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Edit3,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { SCRIPTURE_SANCTUARY_BACKDROP_URL } from '../../../../shared/mediaSanitizers';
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
import { apiFetch, loadOfflineSnapshot, saveOfflineSnapshot } from '../../../services/api';

export const BiblesModule: React.FC<{
  onProject: (patch: Record<string, unknown>) => void;
}> = ({ onProject }) => {
  const [data, setData] = useState<{ versions: any[]; books: any[]; verses: any[] }>({
    versions: [],
    books: [],
    verses: [],
  });
  const [versionId, setVersionId] = useState('');
  const [bookId, setBookId] = useState('');
  const [chapter, setChapter] = useState<number>(1);
  const [testamentFilter, setTestamentFilter] = useState<'all' | 'AT' | 'NT'>('all');
  const [verseFilter, setVerseFilter] = useState<string>('all');
  const [selectedVerseNums, setSelectedVerseNums] = useState<number[]>([]);
  const [search, setSearch] = useState('');

  const [statsByCode, setStatsByCode] = useState<Record<string, BibleVersionCacheStats>>({});
  const [phraseResults, setPhraseResults] = useState<BiblePhraseSearchResult[]>([]);
  const [searchedChaptersCount, setSearchedChaptersCount] = useState(0);
  const [searchingPhrases, setSearchingPhrases] = useState(false);

  const fetchedKeysRef = useRef<Set<string>>(new Set());
  const pendingSelectionRef = useRef<{
    bookOrder: number;
    chapter: number;
    verseStart?: number;
    verseEnd?: number;
  } | null>(null);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [chapterNotice, setChapterNotice] = useState('');

  const [showAddVerse, setShowAddVerse] = useState(false);
  const [newVerseNum, setNewVerseNum] = useState<number>(1);
  const [newVerseText, setNewVerseText] = useState('');
  const [savingVerse, setSavingVerse] = useState(false);
  const [editingVerseId, setEditingVerseId] = useState<string | null>(null);
  const [editingVerseText, setEditingVerseText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [lastProjectedVerse, setLastProjectedVerse] = useState<{
    bookOrder: number;
    chapter: number;
    verse: number;
    versionId: string;
  } | null>(null);
  const [compareTarget, setCompareTarget] = useState<{
    bookOrder: number;
    bookName: string;
    chapter: number;
    verse: number;
  } | null>(null);
  const [loadingCompare, setLoadingCompare] = useState(false);

  const refreshCacheMeta = useCallback(async (versionsList: any[]) => {
    const codes = versionsList.map((v) => v.code).filter(Boolean);
    if (codes.length > 0) {
      const stats = await getAllCachedVersionStats(codes);
      setStatsByCode(stats);
    }
  }, []);

  const loadBibles = useCallback(() => {
    const pickInitialVersion = (versionsList: any[]) => {
      const remembered = getRememberedBibleVersionCode();
      const matched = remembered
        ? versionsList.find((v) => String(v.code).toUpperCase() === remembered)
        : undefined;
      const chosen = matched || versionsList?.[0];
      if (chosen?.code) recordBibleVersionChoice(chosen.code);
      return chosen?.id || '';
    };

    apiFetch('/api/bibles')
      .then((res) => {
        setData(res);
        saveOfflineSnapshot('bibles', res);
        setVersionId((prev) => prev || pickInitialVersion(res.versions || []));
        void refreshCacheMeta(res.versions || []);
      })
      .catch(async () => {
        const cached = await loadOfflineSnapshot('bibles');
        if (cached) {
          setData(cached);
          setVersionId((prev) => prev || pickInitialVersion(cached.versions || []));
          void refreshCacheMeta(cached.versions || []);
        }
      });
  }, [refreshCacheMeta]);

  useEffect(() => {
    loadBibles();
  }, [loadBibles]);

  useEffect(() => {
    if (data.versions.length === 0) return;
    void refreshCacheMeta(data.versions);
    return subscribeBibleCacheUpdates(() => {
      void refreshCacheMeta(data.versions);
    });
  }, [data.versions, refreshCacheMeta]);

  const booksById = useMemo(() => {
    const map = new Map<string, any>();
    for (const b of data.books) map.set(b.id, b);
    return map;
  }, [data.books]);

  const versionsById = useMemo(() => {
    const map = new Map<string, any>();
    for (const v of data.versions) map.set(v.id, v);
    return map;
  }, [data.versions]);

  const verseCountByBookId = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of data.verses) {
      map.set(v.book_id, (map.get(v.book_id) || 0) + 1);
    }
    return map;
  }, [data.verses]);

  const versionBooks = useMemo(
    () =>
      data.books
        .filter((b) => b.version_id === versionId)
        .sort((a, b) => (a.book_order || 0) - (b.book_order || 0)),
    [data.books, versionId]
  );

  const filteredVersionBooks = useMemo(() => {
    if (testamentFilter === 'all') return versionBooks;
    return versionBooks.filter((b) => b.testament === testamentFilter);
  }, [versionBooks, testamentFilter]);

  const activeVersion = useMemo(() => versionsById.get(versionId), [versionsById, versionId]);
  const activeBook = useMemo(() => versionBooks.find((b) => b.id === bookId), [versionBooks, bookId]);

  useEffect(() => {
    if (versionBooks.length === 0) return;
    if (versionBooks.some((b) => b.id === bookId)) return;

    const prevBook = booksById.get(bookId);
    if (prevBook) {
      const matching = versionBooks.find(
        (b) => b.book_order === prevBook.book_order || b.name === prevBook.name
      );
      if (matching) {
        setBookId(matching.id);
        return;
      }
    }

    const juan = versionBooks.find((b) => b.book_order === 43);
    const firstWithVerses = versionBooks.find((b) => (verseCountByBookId.get(b.id) || 0) > 0);
    const fallback = juan || firstWithVerses || versionBooks[0];
    setBookId(fallback.id);
    if (fallback.book_order === 43 && !prevBook) {
      setChapter(3);
    }
  }, [versionBooks, bookId, booksById, verseCountByBookId]);

  const chapterCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const v of data.verses) {
      if (v.version_id === versionId && v.book_id === bookId) {
        map.set(Number(v.chapter), (map.get(Number(v.chapter)) || 0) + 1);
      }
    }
    return map;
  }, [data.verses, versionId, bookId]);

  const mergeFetchedChapter = useCallback(
    (targetVerId: string, targetBookId: string, targetCh: number, fetchedVerses: any[]) => {
      if (!Array.isArray(fetchedVerses) || fetchedVerses.length === 0) return;
      setData((prev) => {
        const remaining = prev.verses.filter(
          (v) =>
            !(
              v.version_id === targetVerId &&
              v.book_id === targetBookId &&
              Number(v.chapter) === Number(targetCh)
            )
        );
        const merged = [...remaining, ...fetchedVerses];
        const next = { ...prev, verses: merged };
        saveOfflineSnapshot('bibles', next);
        return next;
      });
    },
    []
  );

  const fetchChapter = useCallback(
    async (targetVerId: string, targetBookId: string, targetCh: number, forceRefresh = false) => {
      const key = `${targetVerId}:${targetBookId}:${targetCh}`;
      if (!forceRefresh && fetchedKeysRef.current.has(key)) return;
      fetchedKeysRef.current.add(key);
      setLoadingChapter(true);
      setChapterNotice('');
      try {
        const params = new URLSearchParams({
          versionId: targetVerId,
          bookId: targetBookId,
          chapter: String(targetCh),
          ...(forceRefresh ? { refresh: '1' } : {}),
        });
        const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
        if (Array.isArray(res?.verses) && res.verses.length > 0) {
          mergeFetchedChapter(targetVerId, targetBookId, targetCh, res.verses);
        }
        if (res?.offlineFallback) {
          fetchedKeysRef.current.delete(key);
          setChapterNotice('Mostrando versículos locales incluidos para este capítulo.');
        }
      } catch {
        fetchedKeysRef.current.delete(key);
        setChapterNotice('Mostrando los versículos locales de esta versión.');
      } finally {
        setLoadingChapter(false);
      }
    },
    [mergeFetchedChapter]
  );

  useEffect(() => {
    if (!versionId || !bookId || !chapter) return;
    if (!activeBook || activeBook.version_id !== versionId) return;
    const clampedCh = Math.max(1, Math.min(activeBook.chapters_count || 1, chapter));
    if (clampedCh !== chapter) {
      setChapter(clampedCh);
      return;
    }
    void fetchChapter(versionId, bookId, clampedCh, false);
  }, [versionId, bookId, chapter, activeBook, fetchChapter]);

  const chapterList = useMemo(() => {
    const total = activeBook?.chapters_count || 1;
    const list: number[] = [];
    for (let i = 1; i <= total; i++) list.push(i);
    return list;
  }, [activeBook]);

  const chapterVerses = useMemo(
    () =>
      data.verses
        .filter((v) => v.version_id === versionId && v.book_id === bookId && Number(v.chapter) === Number(chapter))
        .sort((a, b) => a.verse - b.verse),
    [data.verses, versionId, bookId, chapter]
  );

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

  const parsedCitation = useMemo(() => parseBibleCitation(search), [search]);
  const referenceOptions = useMemo(() => searchBibleReferenceOptions(search, 6), [search]);

  const activeStats = useMemo(() => {
    const code = String(activeVersion?.code || '').toUpperCase();
    return code ? statsByCode[code] : undefined;
  }, [activeVersion, statsByCode]);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed.length < 2 || !activeVersion || !versionId) {
      setPhraseResults([]);
      setSearchedChaptersCount(0);
      setSearchingPhrases(false);
      return;
    }

    let cancelled = false;
    setSearchingPhrases(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchBiblePhrasesOffline({
          query: trimmed,
          versionCode: activeVersion.code,
          versionId,
          books: data.books,
          extraVerses: data.verses,
          maxResults: 80,
        });
        if (!cancelled) {
          setPhraseResults(res.results);
          setSearchedChaptersCount(res.searchedChapters);
        }
      } finally {
        if (!cancelled) setSearchingPhrases(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, activeVersion, versionId, data.books, data.verses, activeStats?.cachedChapters]);

  const displayedVerses = useMemo(() => {
    if (search.trim()) {
      return phraseResults.map((r) => ({
        id: r.id,
        version_id: r.versionId,
        book_id: r.bookId,
        chapter: r.chapter,
        verse: r.verse,
        text: r.text,
      }));
    }
    if (verseFilter !== 'all') {
      return chapterVerses.filter((v) => String(v.verse) === verseFilter);
    }
    return chapterVerses;
  }, [search, phraseResults, verseFilter, chapterVerses]);

  const selectedVerses = useMemo(
    () =>
      chapterVerses
        .filter((v) => selectedVerseNums.includes(Number(v.verse)))
        .sort((a, b) => a.verse - b.verse),
    [chapterVerses, selectedVerseNums]
  );

  const handleSwitchVersion = (nextVersionId: string) => {
    if (nextVersionId === versionId) return;
    const nextVer = versionsById.get(nextVersionId);
    if (nextVer?.code) {
      recordBibleVersionChoice(nextVer.code);
    }
    const currentOrder = activeBook?.book_order;
    const nextBooks = data.books.filter((b) => b.version_id === nextVersionId);
    const matchingBook =
      (currentOrder ? nextBooks.find((b) => b.book_order === currentOrder) : undefined) ||
      (activeBook ? nextBooks.find((b) => b.name === activeBook.name) : undefined) ||
      nextBooks[0];

    setVersionId(nextVersionId);
    if (matchingBook) {
      setBookId(matchingBook.id);
      setChapter((prev) => Math.max(1, Math.min(matchingBook.chapters_count || 1, prev)));
    }
    setVerseFilter('all');
    setEditingVerseId(null);
  };

  const handleSelectBook = (nextBookId: string) => {
    const nextBook = versionBooks.find((b) => b.id === nextBookId);
    setBookId(nextBookId);
    if (nextBook) {
      setChapter((prev) => (prev >= 1 && prev <= (nextBook.chapters_count || 1) ? prev : 1));
    }
    setSearch('');
    setVerseFilter('all');
    setSelectedVerseNums([]);
    setEditingVerseId(null);
  };

  const jumpToCitation = (cit: { bookOrder: number; chapter: number; verseStart?: number; verseEnd?: number }) => {
    const targetBook = versionBooks.find((b) => b.book_order === cit.bookOrder);
    if (!targetBook) return;
    if (testamentFilter !== 'all' && targetBook.testament !== testamentFilter) {
      setTestamentFilter('all');
    }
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
    setSearch('');
  };

  const projectReferenceOption = async (opt: BibleReferenceOption) => {
    const targetBook = versionBooks.find((b) => b.book_order === opt.bookOrder);
    if (!targetBook || !activeVersion) return;
    jumpToCitation(opt);
    let chVerses = data.verses
      .filter(
        (v) =>
          v.version_id === activeVersion.id &&
          v.book_id === targetBook.id &&
          Number(v.chapter) === Number(opt.chapter)
      )
      .sort((a, b) => Number(a.verse) - Number(b.verse));

    if (chVerses.length === 0) {
      const params = new URLSearchParams({
        versionId: activeVersion.id,
        bookId: targetBook.id,
        chapter: String(opt.chapter),
      });
      try {
        const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
        if (Array.isArray(res?.verses)) {
          mergeFetchedChapter(activeVersion.id, targetBook.id, opt.chapter, res.verses);
          chVerses = res.verses;
        }
      } catch {
        // ignore network error
      }
    }

    const toShow = opt.verseStart
      ? chVerses.filter(
          (v) => Number(v.verse) >= opt.verseStart! && Number(v.verse) <= (opt.verseEnd || opt.verseStart!)
        )
      : chVerses.slice(0, 1);

    if (toShow.length === 1) {
      projectSingleVerse(toShow[0]);
    } else if (toShow.length > 1) {
      const rangeStr = formatVerseNumbers(toShow.map((v) => Number(v.verse)));
      const refLabel = `${targetBook.name} ${opt.chapter}:${rangeStr} (${activeVersion.code})`;
      onProject({
        mode: 'live',
        itemType: 'bible',
        itemId: `${toShow[0].id}-multi`,
        title: refLabel,
        content: toShow.map((v) => `${v.verse} ${v.text}`).join(' '),
        reference: refLabel,
        sectionLabel: 'Escritura',
        slideIndex: 0,
        totalSlides: 1,
        nextLabel: '',
        nextContent: '',
        backgroundUrl: SCRIPTURE_SANCTUARY_BACKDROP_URL,
        backgroundMediaType: 'image',
        mediaType: 'image',
      });
    }
  };

  const toggleSelectVerse = (verseNum: number) => {
    setSelectedVerseNums((prev) =>
      prev.includes(verseNum) ? prev.filter((x) => x !== verseNum) : [...prev, verseNum]
    );
  };

  const projectSingleVerse = (v: any, overrideVersion?: any) => {
    const book = booksById.get(v.book_id);
    const ver = overrideVersion || versionsById.get(v.version_id) || activeVersion;
    const refLabel = `${book?.name || ''} ${v.chapter}:${v.verse}${ver?.code ? ` (${ver.code})` : ''}`;
    onProject({
      mode: 'live',
      itemType: 'bible',
      itemId: v.id,
      title: refLabel,
      content: v.text,
      reference: refLabel,
      sectionLabel: 'Escritura',
      slideIndex: 0,
      totalSlides: 1,
      nextLabel: '',
      nextContent: '',
      backgroundUrl: SCRIPTURE_SANCTUARY_BACKDROP_URL,
      backgroundMediaType: 'image',
      mediaType: 'image',
    });
    if (book) {
      setLastProjectedVerse({
        bookOrder: book.book_order,
        chapter: Number(v.chapter),
        verse: Number(v.verse),
        versionId: v.version_id,
      });
    }
  };

  const projectSelectedVerses = () => {
    if (selectedVerses.length === 0 || !activeBook) return;
    if (selectedVerses.length === 1) {
      projectSingleVerse(selectedVerses[0]);
      return;
    }
    const rangeStr = formatVerseNumbers(selectedVerses.map((v) => v.verse));
    const refLabel = `${activeBook.name} ${chapter}:${rangeStr}${
      activeVersion?.code ? ` (${activeVersion.code})` : ''
    }`;
    const combinedText = selectedVerses.map((v) => `${v.verse} ${v.text}`).join(' ');
    onProject({
      mode: 'live',
      itemType: 'bible',
      itemId: `${selectedVerses[0].id}-multi`,
      title: refLabel,
      content: combinedText,
      reference: refLabel,
      sectionLabel: 'Escritura',
      slideIndex: 0,
      totalSlides: 1,
      nextLabel: '',
      nextContent: '',
      backgroundUrl: SCRIPTURE_SANCTUARY_BACKDROP_URL,
      backgroundMediaType: 'image',
      mediaType: 'image',
    });
    setLastProjectedVerse({
      bookOrder: activeBook.book_order,
      chapter: Number(chapter),
      verse: Number(selectedVerses[selectedVerses.length - 1].verse),
      versionId,
    });
  };

  const handleStepProjectedVerse = (delta: -1 | 1) => {
    if (!lastProjectedVerse) return;
    const idx = chapterVerses.findIndex((v) => Number(v.verse) === lastProjectedVerse.verse);
    if (idx === -1) return;
    const target = chapterVerses[idx + delta];
    if (!target) return;
    setSelectedVerseNums([Number(target.verse)]);
    projectSingleVerse(target);
  };

  const handleOpenCompare = async (v: any) => {
    const book = booksById.get(v.book_id);
    if (!book) return;
    setCompareTarget({
      bookOrder: book.book_order,
      bookName: book.name,
      chapter: Number(v.chapter),
      verse: Number(v.verse),
    });
    setLoadingCompare(true);
    try {
      for (const ver of data.versions) {
        const targetBook = data.books.find(
          (b) => b.version_id === ver.id && b.book_order === book.book_order
        );
        if (!targetBook) continue;
        const alreadyCached = data.verses.some(
          (item) =>
            item.version_id === ver.id &&
            item.book_id === targetBook.id &&
            Number(item.chapter) === Number(v.chapter) &&
            Number(item.verse) === Number(v.verse)
        );
        if (!alreadyCached || !fetchedKeysRef.current.has(`${ver.id}:${targetBook.id}:${v.chapter}`)) {
          await fetchChapter(ver.id, targetBook.id, Number(v.chapter), false);
        }
      }
    } finally {
      setLoadingCompare(false);
    }
  };

  const handleAddVerse = async (e: React.FormEvent) => {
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
      setNewVerseText('');
      setNewVerseNum((n) => n + 1);
      setShowAddVerse(false);
      await fetchChapter(versionId, bookId, chapter, false);
      loadBibles();
    } finally {
      setSavingVerse(false);
    }
  };

  const handleSaveEditVerse = async (verseId: string) => {
    if (!editingVerseText.trim()) return;
    setSavingEdit(true);
    try {
      const res = await apiFetch(`/api/bibles/verses/${verseId}`, {
        method: 'PUT',
        body: JSON.stringify({ text: editingVerseText.trim() }),
      });
      if (res?.verse) {
        setData((prev) => {
          const next = {
            ...prev,
            verses: prev.verses.map((v) => (v.id === verseId ? res.verse : v)),
          };
          saveOfflineSnapshot('bibles', next);
          return next;
        });
      }
      setEditingVerseId(null);
      setEditingVerseText('');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteVerse = async (verseId: string) => {
    await apiFetch(`/api/bibles/verses/${verseId}`, { method: 'DELETE' });
    setData((prev) => {
      const next = {
        ...prev,
        verses: prev.verses.filter((v) => v.id !== verseId),
      };
      saveOfflineSnapshot('bibles', next);
      return next;
    });
    setConfirmDeleteId(null);
  };

  const canPrevChapter = chapter > 1;
  const canNextChapter = Boolean(activeBook && chapter < (activeBook.chapters_count || 1));

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5">
              <BookOpen className="w-5 h-5 text-cyan-400" />
              <div>
                <h2 className="font-display text-base font-bold text-white">Explorador Bíblico</h2>
                <p className="text-xs text-slate-400">
                  66 libros completos · RVR1960, NVI, DHH y NTV listos para lectura y proyección.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] p-1">
              {data.versions.map((v) => {
                const active = v.id === versionId;
                const code = String(v.code || '').toUpperCase();
                const st = statsByCode[code];
                const isReady = st?.isComplete !== false;
                return (
                  <button
                    key={v.id}
                    type="button"
                    title={`${v.name} · 100% Lista (${TOTAL_BIBLE_CHAPTERS} cap.)`}
                    onClick={() => handleSwitchVersion(v.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                      active ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white hover:bg-[#151D2E]'
                    }`}
                  >
                    <span>{v.code}</span>
                    {isReady && (
                      <CheckCircle2 className={`w-3 h-3 ${active ? 'text-slate-900' : 'text-emerald-400'}`} />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (parsedCitation) {
                      e.preventDefault();
                      jumpToCitation(parsedCitation);
                    } else if (referenceOptions.length > 0) {
                      e.preventDefault();
                      jumpToCitation(referenceOptions[0]);
                    }
                  }
                }}
                placeholder="Buscar cita (Juan 3:16, Salmo 23) o frase..."
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-9 pr-8 py-2 text-xs text-white"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
                  title="Limpiar búsqueda"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {parsedCitation && (
              <button
                type="button"
                onClick={() => jumpToCitation(parsedCitation)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
              >
                Ir a {parsedCitation.bookName} {parsedCitation.chapter}
                {parsedCitation.verseStart
                  ? `:${parsedCitation.verseStart}${
                      parsedCitation.verseEnd && parsedCitation.verseEnd !== parsedCitation.verseStart
                        ? `-${parsedCitation.verseEnd}`
                        : ''
                    }`
                  : ''}
              </button>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-300 flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              {activeVersion?.code || 'RVR1960'} · 100% Lista
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-[11px] text-slate-400 font-mono-tabular">
              66 libros · {TOTAL_BIBLE_CHAPTERS.toLocaleString('es-ES')} capítulos completos
            </span>
          </div>

          <div className="text-[11px] text-emerald-300/90 font-medium">
            4 versiones incluidas y listas sin descarga manual
          </div>
        </div>

        {search.trim().length > 0 && referenceOptions.length > 0 && (
          <div className="rounded-lg border border-cyan-500/30 bg-[#070B12] p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
              Citas y libros coincidentes ({referenceOptions.length})
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {referenceOptions.map((opt) => (
                <div
                  key={opt.id}
                  className="rounded-lg border border-[#1E2942] bg-[#0E1420] px-3 py-2 flex items-center justify-between gap-2"
                >
                  <button type="button" onClick={() => jumpToCitation(opt)} className="text-left min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate">{opt.label}</div>
                    <div className="text-[10px] text-slate-400">
                      {opt.testament} · Cap. {opt.chapter} de {opt.chaptersCount}
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => jumpToCitation(opt)}
                      className="rounded px-2 py-1 text-[10px] border border-[#1E2942] text-slate-300 hover:text-white"
                    >
                      Abrir
                    </button>
                    <button
                      type="button"
                      onClick={() => void projectReferenceOption(opt)}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                    >
                      <Play className="w-2.5 h-2.5" />
                      Proyectar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="text-slate-400 mr-1">Testamento:</span>
              {(
                [
                  ['all', 'Todos (66)'],
                  ['AT', 'Antiguo Testamento (39)'],
                  ['NT', 'Nuevo Testamento (27)'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTestamentFilter(key)}
                  className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    testamentFilter === key
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-[#1E2942] bg-[#070B12] text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!canPrevChapter}
                onClick={() => {
                  setChapter((c) => Math.max(1, c - 1));
                  setSelectedVerseNums([]);
                  setVerseFilter('all');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Cap. anterior
              </button>
              <button
                type="button"
                disabled={!canNextChapter}
                onClick={() => {
                  setChapter((c) => c + 1);
                  setSelectedVerseNums([]);
                  setVerseFilter('all');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white disabled:opacity-40"
              >
                Cap. siguiente <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={loadingChapter || !versionId || !bookId}
                onClick={() => void fetchChapter(versionId, bookId, chapter, true)}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/40 disabled:opacity-40"
                title="Recargar capítulo completo"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingChapter ? 'animate-spin' : ''}`} />
                Recargar capítulo
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">1. Versión</label>
              <select
                value={versionId}
                onChange={(e) => handleSwitchVersion(e.target.value)}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                {data.versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.code} — {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">2. Libro</label>
              <select
                value={bookId}
                onChange={(e) => handleSelectBook(e.target.value)}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                {filteredVersionBooks.map((b) => {
                  const count = verseCountByBookId.get(b.id) || 0;
                  return (
                    <option key={b.id} value={b.id}>
                      {b.book_order}. {b.name} ({b.chapters_count} cap.){count > 0 ? ` · ${count} v.` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">3. Capítulo</label>
              <select
                value={chapter}
                onChange={(e) => {
                  setChapter(Number(e.target.value));
                  setSearch('');
                  setVerseFilter('all');
                  setSelectedVerseNums([]);
                }}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white font-mono-tabular"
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
              <label className="block text-[11px] font-semibold text-slate-400">4. Versículos</label>
              <select
                value={verseFilter}
                onChange={(e) => {
                  setVerseFilter(e.target.value);
                  setSearch('');
                }}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white font-mono-tabular"
              >
                <option value="all">Todos los versículos ({chapterVerses.length})</option>
                {chapterVerses.map((v) => (
                  <option key={v.id} value={String(v.verse)}>
                    Versículo {v.verse}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2942] pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            {(loadingChapter || searchingPhrases) && <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />}
            {search.trim() ? (
              <span>
                Coincidencias de frase ({activeVersion?.code || ''}) para{' '}
                <strong className="text-white">“{search}”</strong> ({displayedVerses.length} ·{' '}
                {searchedChaptersCount}/{TOTAL_BIBLE_CHAPTERS} cap. buscados)
              </span>
            ) : (
              <span>
                Mostrando{' '}
                <strong className="text-white">
                  {activeBook?.name || ''} {chapter}
                </strong>{' '}
                · {activeVersion?.code || ''} ({displayedVerses.length} versículos)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {lastProjectedVerse &&
              activeBook &&
              lastProjectedVerse.bookOrder === activeBook.book_order &&
              lastProjectedVerse.chapter === chapter && (
                <div className="flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-200">
                  <span className="font-semibold mr-1">En Vivo v.{lastProjectedVerse.verse}</span>
                  <button
                    type="button"
                    onClick={() => handleStepProjectedVerse(-1)}
                    className="rounded px-1.5 py-0.5 hover:bg-cyan-500/20"
                    title="Proyectar versículo anterior"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepProjectedVerse(1)}
                    className="rounded px-1.5 py-0.5 hover:bg-cyan-500/20"
                    title="Proyectar versículo siguiente"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

            {!search.trim() && chapterVerses.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedVerseNums(chapterVerses.map((v) => Number(v.verse)))}
                  className="text-xs text-cyan-300 hover:text-cyan-200 font-medium px-2 py-1"
                >
                  Seleccionar todos
                </button>
                {selectedVerseNums.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedVerseNums([])}
                    className="text-xs text-slate-400 hover:text-white px-2 py-1"
                  >
                    Limpiar ({selectedVerseNums.length})
                  </button>
                )}
              </>
            )}

            {selectedVerses.length > 0 && (
              <button
                type="button"
                onClick={projectSelectedVerses}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                <Play className="w-3.5 h-3.5" />
                Proyectar {selectedVerses.length} versículo{selectedVerses.length > 1 ? 's' : ''}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setNewVerseNum(chapterVerses.length > 0 ? chapterVerses[chapterVerses.length - 1].verse + 1 : 1);
                setShowAddVerse((v) => !v);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs font-medium text-cyan-300 hover:border-cyan-500/40"
            >
              <Plus className="w-3.5 h-3.5" />
              {showAddVerse ? 'Cerrar' : 'Agregar Versículo'}
            </button>
          </div>
        </div>

        {chapterNotice && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            {chapterNotice}
          </div>
        )}

        {showAddVerse && (
          <form onSubmit={handleAddVerse} className="rounded-lg border border-cyan-500/40 bg-[#070B12] p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-cyan-300">
              Guardar o actualizar versículo en {activeBook?.name} {chapter} ({activeVersion?.code})
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="number"
                min={1}
                max={200}
                required
                value={newVerseNum}
                onChange={(e) => setNewVerseNum(Number(e.target.value))}
                placeholder="v."
                className="w-20 rounded-lg border border-[#1E2942] bg-[#0E1420] px-3 py-1.5 text-xs text-white font-mono-tabular"
              />
              <input
                type="text"
                required
                value={newVerseText}
                onChange={(e) => setNewVerseText(e.target.value)}
                placeholder="Texto completo del versículo..."
                className="flex-1 rounded-lg border border-[#1E2942] bg-[#0E1420] px-3 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                disabled={savingVerse}
                className="px-4 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 disabled:opacity-50"
              >
                {savingVerse ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        )}
      </div>

      {compareTarget && (
        <div className="rounded-xl border border-cyan-500/40 bg-[#0E1420] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Columns2 className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white">
                Comparar versiones — {compareTarget.bookName} {compareTarget.chapter}:{compareTarget.verse}
              </h3>
              {loadingCompare && <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />}
            </div>
            <button
              type="button"
              onClick={() => setCompareTarget(null)}
              className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-xs text-slate-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" /> Cerrar
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.versions.map((ver) => {
              const targetBook = data.books.find(
                (b) => b.version_id === ver.id && b.book_order === compareTarget.bookOrder
              );
              const matchVerse = targetBook
                ? data.verses.find(
                    (item) =>
                      item.version_id === ver.id &&
                      item.book_id === targetBook.id &&
                      Number(item.chapter) === compareTarget.chapter &&
                      Number(item.verse) === compareTarget.verse
                  )
                : undefined;

              return (
                <div
                  key={ver.id}
                  className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3 flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-bold text-cyan-300">
                        {ver.code} · {ver.name}
                      </span>
                    </div>
                    {matchVerse ? (
                      <p className="text-xs text-slate-100 leading-relaxed">{matchVerse.text}</p>
                    ) : (
                      <p className="text-xs text-slate-500 italic">
                        {loadingCompare ? 'Cargando texto...' : 'Versículo no disponible en esta versión.'}
                      </p>
                    )}
                  </div>
                  {matchVerse && (
                    <button
                      type="button"
                      onClick={() => projectSingleVerse(matchVerse, ver)}
                      className="self-end px-3 py-1 rounded-md bg-cyan-500 text-slate-950 text-[11px] font-semibold hover:bg-cyan-400"
                    >
                      Proyectar {ver.code}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {loadingChapter && displayedVerses.length === 0 ? (
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-10 text-center space-y-2">
          <Loader2 className="w-6 h-6 text-cyan-400 animate-spin mx-auto" />
          <p className="text-sm text-slate-300">
            Cargando {activeBook?.name} capítulo {chapter} ({activeVersion?.code})...
          </p>
        </div>
      ) : displayedVerses.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#1E2942] bg-[#0E1420] p-8 text-center space-y-3">
          <p className="text-sm text-slate-300">
            {search.trim()
              ? `No se encontraron versículos que coincidan con “${search}”.`
              : `No hay versículos disponibles todavía para ${activeBook?.name} capítulo ${chapter} (${activeVersion?.code}).`}
          </p>
          <p className="text-xs text-slate-400">
            {search.trim()
              ? 'Escribe una cita completa (por ejemplo “Juan 3:16” o “Salmos 23”) para ir directo al capítulo y mostrarlo al instante.'
              : 'Puedes recargar el capítulo o agregar versículos manualmente.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {!search.trim() && versionId && bookId && (
              <button
                type="button"
                onClick={() => void fetchChapter(versionId, bookId, chapter, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Recargar {activeBook?.name} {chapter}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setNewVerseNum(1);
                setShowAddVerse(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar versículo a {activeBook?.name} {chapter}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {displayedVerses.map((v) => {
            const book = booksById.get(v.book_id);
            const ver = versionsById.get(v.version_id) || activeVersion;
            const refLabel = `${book?.name || ''} ${v.chapter}:${v.verse} (${ver?.code || ''})`;
            const isChecked = !search.trim() && selectedVerseNums.includes(Number(v.verse));
            const isLive =
              lastProjectedVerse &&
              lastProjectedVerse.versionId === v.version_id &&
              lastProjectedVerse.bookOrder === book?.book_order &&
              lastProjectedVerse.chapter === Number(v.chapter) &&
              lastProjectedVerse.verse === Number(v.verse);
            const isEditing = editingVerseId === v.id;

            return (
              <div
                key={v.id}
                className={`rounded-xl border bg-[#0E1420] p-4 flex flex-col justify-between gap-3 transition-colors ${
                  isLive
                    ? 'border-cyan-500 bg-cyan-500/10'
                    : isChecked
                    ? 'border-cyan-400/70 bg-cyan-500/5'
                    : 'border-[#1E2942]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {!search.trim() && (
                    <button
                      type="button"
                      onClick={() => toggleSelectVerse(Number(v.verse))}
                      className="mt-0.5 shrink-0 text-slate-400 hover:text-cyan-300"
                      title="Seleccionar para proyección múltiple"
                    >
                      {isChecked ? <CheckSquare className="w-4 h-4 text-cyan-400" /> : <Square className="w-4 h-4" />}
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cyan-300">{refLabel}</span>
                      {isLive && (
                        <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-400">
                          En Vivo
                        </span>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="mt-2 space-y-2">
                        <textarea
                          rows={3}
                          value={editingVerseText}
                          onChange={(e) => setEditingVerseText(e.target.value)}
                          className="w-full rounded-lg border border-cyan-500/50 bg-[#070B12] p-2.5 text-xs text-white leading-relaxed"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingVerseId(null);
                              setEditingVerseText('');
                            }}
                            className="px-2.5 py-1 rounded-md border border-[#1E2942] text-[11px] text-slate-300 hover:text-white"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit || !editingVerseText.trim()}
                            onClick={() => void handleSaveEditVerse(v.id)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-cyan-500 text-slate-950 text-[11px] font-semibold hover:bg-cyan-400 disabled:opacity-50"
                          >
                            <Check className="w-3 h-3" />
                            {savingEdit ? 'Guardando...' : 'Guardar'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-sm text-slate-100 leading-relaxed">
                        {search.trim()
                          ? splitBibleHighlightSegments(v.text, search).map((seg, idx) =>
                              seg.highlighted ? (
                                <mark
                                  key={idx}
                                  className="rounded bg-amber-400/25 px-0.5 text-amber-200 font-semibold"
                                >
                                  {seg.text}
                                </mark>
                              ) : (
                                <React.Fragment key={idx}>{seg.text}</React.Fragment>
                              )
                            )
                          : v.text}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1D273B]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleOpenCompare(v)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-cyan-300 hover:bg-[#151D2E]"
                      title="Comparar en RVR1960, NVI, DHH y NTV"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      Comparar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVerseId(v.id);
                        setEditingVerseText(v.text);
                        setConfirmDeleteId(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-white hover:bg-[#151D2E]"
                      title="Editar texto del versículo"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    {confirmDeleteId === v.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteVerse(v.id)}
                          className="rounded-md bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-md px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(v.id)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-rose-400 hover:bg-[#151D2E]"
                        title="Eliminar versículo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {search.trim() && book && (
                      <button
                        type="button"
                        onClick={() => {
                          setBookId(book.id);
                          setChapter(Number(v.chapter));
                          setSelectedVerseNums([Number(v.verse)]);
                          setVerseFilter('all');
                          setSearch('');
                        }}
                        className="rounded-md px-2 py-1 text-[11px] text-cyan-300 hover:bg-cyan-500/10"
                      >
                        Abrir capítulo
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => projectSingleVerse(v)}
                    className="px-4 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
                  >
                    Proyectar Versículo
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
