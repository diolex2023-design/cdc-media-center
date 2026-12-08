import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  CloudUpload,
  Download,
  HardDrive,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  X,
} from 'lucide-react';
import { apiFetch, isCloudModeEnabled } from '../services/api';
import {
  getCloudBibleVersionsStatus,
  syncAllBiblesToCloud,
  type CloudBibleSyncProgress,
  type CloudBibleVersionStatus,
} from '../services/firebaseCloud';
import {
  BibleDownloadProgress,
  BiblePhraseSearchResult,
  BibleVersionCacheStats,
  BibleVersionUsageRecord,
  downloadFullBibleVersion,
  getAllCachedVersionStats,
  getBibleVersionHistory,
  getRememberedBibleVersionCode,
  recordBibleVersionChoice,
  searchBiblePhrasesOffline,
  subscribeBibleCacheUpdates,
} from '../services/bibleCache';
import {
  BibleReferenceOption,
  formatVerseNumbers,
  searchBibleReferenceOptions,
  splitBibleHighlightSegments,
  TOTAL_BIBLE_CHAPTERS,
} from '../../shared/bibleCatalog';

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
  onProjectBibleItem?: (patch: Record<string, unknown>) => void;
  onVerseCreated?: () => Promise<void> | void;
  accent?: 'amber' | 'cyan';
}

export const BibleResourcePicker: React.FC<BibleResourcePickerProps> = ({
  bibles,
  onAddBibleItem,
  onProjectBibleItem,
  onVerseCreated,
}) => {
  const [versionId, setVersionId] = useState('');
  const [bookId, setBookId] = useState('');
  const [chapter, setChapter] = useState<number>(3);
  const [verseFilter, setVerseFilter] = useState<string>('all');
  const [selectedVerseNums, setSelectedVerseNums] = useState<number[]>([]);
  const [addedFeedback, setAddedFeedback] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [actionBusyKey, setActionBusyKey] = useState('');

  // Version history + offline cache stats + Firebase cloud status + download state
  const [statsByCode, setStatsByCode] = useState<Record<string, BibleVersionCacheStats>>({});
  const [cloudStatsByCode, setCloudStatsByCode] = useState<Record<string, CloudBibleVersionStatus>>({});
  const [versionHistory, setVersionHistory] = useState<BibleVersionUsageRecord[]>(() =>
    getBibleVersionHistory()
  );
  const [downloadProgress, setDownloadProgress] = useState<BibleDownloadProgress | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const [cloudSyncProgress, setCloudSyncProgress] = useState<CloudBibleSyncProgress | null>(null);
  const cloudSyncAbortRef = useRef<AbortController | null>(null);

  // Phrase search state
  const [phraseResults, setPhraseResults] = useState<BiblePhraseSearchResult[]>([]);
  const [searchedChaptersCount, setSearchedChaptersCount] = useState(0);
  const [searchingPhrases, setSearchingPhrases] = useState(false);

  // On-demand chapter fetching & local merge
  const [localFetchedVerses, setLocalFetchedVerses] = useState<any[]>([]);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [chapterLoadError, setChapterLoadError] = useState('');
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

  const refreshCloudStats = useCallback(async () => {
    if (!isCloudModeEnabled()) return;
    try {
      const next = await getCloudBibleVersionsStatus();
      setCloudStatsByCode(next);
    } catch {
      // ignore offline error
    }
  }, []);

  const refreshCacheMeta = useCallback(async () => {
    const codes = bibles.versions.map((v) => v.code).filter(Boolean);
    if (codes.length > 0) {
      const stats = await getAllCachedVersionStats(codes);
      setStatsByCode(stats);
    }
    setVersionHistory(getBibleVersionHistory());
  }, [bibles.versions]);

  useEffect(() => {
    refreshCloudStats();
  }, [refreshCloudStats]);

  useEffect(() => {
    refreshCacheMeta();
    return subscribeBibleCacheUpdates(() => {
      refreshCacheMeta();
    });
  }, [refreshCacheMeta]);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
      cloudSyncAbortRef.current?.abort();
    };
  }, []);

  // Merge prop bibles.verses + locally fetched chapters
  const allVerses = useMemo(() => {
    if (localFetchedVerses.length === 0) return bibles.verses;
    const byId = new Map<string, any>();
    for (const v of bibles.verses) byId.set(v.id, v);
    for (const v of localFetchedVerses) byId.set(v.id, v);
    return Array.from(byId.values());
  }, [bibles.verses, localFetchedVerses]);

  // Initialize remembered version (falling back to first available)
  useEffect(() => {
    if (!versionId && bibles.versions.length > 0) {
      const rememberedCode = getRememberedBibleVersionCode();
      const matched = rememberedCode
        ? bibles.versions.find((v) => String(v.code).toUpperCase() === rememberedCode)
        : undefined;
      const initial = matched || bibles.versions[0];
      setVersionId(initial.id);
      recordBibleVersionChoice(initial.code);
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

  const activeStats = useMemo(() => {
    const code = String(activeVersion?.code || '').toUpperCase();
    return code ? statsByCode[code] : undefined;
  }, [activeVersion, statsByCode]);

  const activeCloudStats = useMemo(() => {
    const code = String(activeVersion?.code || '').toUpperCase();
    return code ? cloudStatsByCode[code] : undefined;
  }, [activeVersion, cloudStatsByCode]);

  const allCloudComplete = useMemo(() => {
    if (bibles.versions.length === 0) return false;
    return bibles.versions.every((v) => cloudStatsByCode[String(v.code || '').toUpperCase()]?.isComplete);
  }, [bibles.versions, cloudStatsByCode]);

  const historyCodesSet = useMemo(
    () => new Set(versionHistory.map((h) => h.code.toUpperCase())),
    [versionHistory]
  );

  const incompleteHistoryVersions = useMemo(() => {
    return bibles.versions.filter((v) => {
      const code = String(v.code || '').toUpperCase();
      return historyCodesSet.has(code) && !statsByCode[code]?.isComplete;
    });
  }, [bibles.versions, historyCodesSet, statsByCode]);

  const fetchChapter = useCallback(
    async (
      targetVerId: string,
      targetBookId: string,
      targetCh: number,
      forceRefresh = false
    ): Promise<any[]> => {
      const key = `${targetVerId}:${targetBookId}:${targetCh}`;
      if (!forceRefresh && fetchedKeysRef.current.has(key)) {
        return allVerses
          .filter(
            (v) =>
              v.version_id === targetVerId &&
              v.book_id === targetBookId &&
              Number(v.chapter) === Number(targetCh)
          )
          .sort((a, b) => Number(a.verse) - Number(b.verse));
      }
      fetchedKeysRef.current.add(key);
      setLoadingChapter(true);
      setChapterLoadError('');
      try {
        const params = new URLSearchParams({
          versionId: targetVerId,
          bookId: targetBookId,
          chapter: String(targetCh),
          ...(forceRefresh ? { refresh: '1' } : {}),
        });
        const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
        const verses: any[] = Array.isArray(res?.verses) ? res.verses : [];
        if (verses.length > 0) {
          setLocalFetchedVerses((prev) => {
            const remaining = prev.filter(
              (v) =>
                !(
                  v.version_id === targetVerId &&
                  v.book_id === targetBookId &&
                  Number(v.chapter) === Number(targetCh)
                )
            );
            return [...remaining, ...verses];
          });
          if (res.fetched && onVerseCreated) {
            onVerseCreated();
          }
        }
        if (res?.offlineFallback) {
          fetchedKeysRef.current.delete(key);
          setChapterLoadError(
            verses.length === 0
              ? 'No se pudo descargar este capítulo sin conexión. Puedes reintentar o descargar la versión completa.'
              : ''
          );
        }
        return verses;
      } catch {
        fetchedKeysRef.current.delete(key);
        setChapterLoadError('Sin conexión o error temporal al cargar este capítulo.');
        return [];
      } finally {
        setLoadingChapter(false);
      }
    },
    [allVerses, onVerseCreated]
  );

  // Auto-load chapter on selection change
  useEffect(() => {
    if (!versionId || !bookId || !activeBook || activeBook.version_id !== versionId) return;
    const clampedCh = Math.max(1, Math.min(activeBook.chapters_count || 1, chapter));
    if (clampedCh !== chapter) {
      setChapter(clampedCh);
      return;
    }
    fetchChapter(versionId, bookId, clampedCh, false);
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

  // Unified Smart Search: (a) Reference/Book options + (b) Offline/Cached Phrase search
  const referenceOptions = useMemo(
    () => searchBibleReferenceOptions(searchQuery, 6),
    [searchQuery]
  );

  useEffect(() => {
    const trimmed = searchQuery.trim();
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
          books: bibles.books,
          extraVerses: allVerses,
          maxResults: 25,
        });
        if (!cancelled) {
          setPhraseResults(res.results);
          setSearchedChaptersCount(res.searchedChapters);
        }
      } finally {
        if (!cancelled) setSearchingPhrases(false);
      }
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, activeVersion, versionId, bibles.books, allVerses, activeStats?.cachedChapters]);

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

  const handleVersionChange = (nextVerId: string) => {
    const nextVer = bibles.versions.find((v) => v.id === nextVerId);
    if (nextVer?.code) {
      recordBibleVersionChoice(nextVer.code);
    }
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
    setChapterLoadError('');
  };

  const handleDownloadVersion = async (targetVer: any) => {
    if (!targetVer?.code) return;
    downloadAbortRef.current?.abort();
    const ctrl = new AbortController();
    downloadAbortRef.current = ctrl;
    const verBooks = bibles.books.filter((b) => b.version_id === targetVer.id);
    await downloadFullBibleVersion({
      versionCode: targetVer.code,
      versionId: targetVer.id,
      booksForVersion: verBooks,
      signal: ctrl.signal,
      onProgress: (prog) => setDownloadProgress(prog),
    });
    await refreshCacheMeta();
  };

  const handleDownloadUsedVersions = async () => {
    for (const ver of incompleteHistoryVersions) {
      if (downloadAbortRef.current?.signal.aborted) break;
      await handleDownloadVersion(ver);
    }
  };

  const handleCancelDownload = () => {
    downloadAbortRef.current?.abort();
    setDownloadProgress((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
  };

  const handleSyncAllBiblesToCloud = async () => {
    if (!isCloudModeEnabled()) return;
    cloudSyncAbortRef.current?.abort();
    const ctrl = new AbortController();
    cloudSyncAbortRef.current = ctrl;
    try {
      const next = await syncAllBiblesToCloud({
        signal: ctrl.signal,
        onProgress: (prog) => setCloudSyncProgress(prog),
      });
      setCloudStatsByCode(next);
      await refreshCacheMeta();
    } catch {
      await refreshCloudStats();
    }
  };

  const handleOpenReferenceOption = (opt: BibleReferenceOption) => {
    const targetBook = versionBooks.find((b) => b.book_order === opt.bookOrder);
    if (!targetBook) return;
    pendingSelectionRef.current = {
      bookOrder: opt.bookOrder,
      chapter: opt.chapter,
      verseStart: opt.verseStart,
      verseEnd: opt.verseEnd,
    };
    setBookId(targetBook.id);
    setChapter(opt.chapter);
    setVerseFilter('all');
    setSelectedVerseNums(
      opt.verseStart
        ? Array.from(
            { length: Math.max(1, (opt.verseEnd || opt.verseStart) - opt.verseStart + 1) },
            (_, idx) => opt.verseStart! + idx
          )
        : []
    );
  };

  const resolveVersesForOption = async (opt: BibleReferenceOption) => {
    const targetBook = versionBooks.find((b) => b.book_order === opt.bookOrder);
    if (!targetBook || !activeVersion) return { targetBook: null, chosen: [] as any[] };
    let chVerses = allVerses
      .filter(
        (v) =>
          v.version_id === activeVersion.id &&
          v.book_id === targetBook.id &&
          Number(v.chapter) === Number(opt.chapter)
      )
      .sort((a, b) => Number(a.verse) - Number(b.verse));

    if (chVerses.length === 0) {
      chVerses = await fetchChapter(activeVersion.id, targetBook.id, opt.chapter, false);
    }

    const chosen = opt.verseStart
      ? chVerses.filter(
          (v) =>
            Number(v.verse) >= opt.verseStart! &&
            Number(v.verse) <= (opt.verseEnd || opt.verseStart!)
        )
      : chVerses.slice(0, 3);

    return { targetBook, chosen };
  };

  const emitVerseSelectionToEvent = async (
    versesList: any[],
    targetBook: any,
    targetChapter: number
  ) => {
    if (!targetBook || versesList.length === 0) return;
    const rangeStr = formatVerseNumbers(versesList.map((v) => Number(v.verse)));
    const refTitle = `${targetBook.name} ${targetChapter}:${rangeStr}${
      activeVersion?.code ? ` (${activeVersion.code})` : ''
    }`;
    const combinedText = versesList
      .map((v) => (versesList.length > 1 ? `${v.verse} ${v.text}` : v.text))
      .join(' ');
    const subtitle =
      versesList.length > 1
        ? `${versesList.length} versículos · ${versesList[0].text.slice(0, 50)}`
        : versesList[0].text.slice(0, 65);

    await onAddBibleItem('bible', versesList[0].id, refTitle, subtitle, {
      versionId: activeVersion?.id,
      versionCode: activeVersion?.code,
      bookId: targetBook.id,
      bookName: targetBook.name,
      chapter: targetChapter,
      verse: versesList[0].verse,
      verseEnd: versesList[versesList.length - 1].verse,
      text: combinedText,
      verses: versesList.map((v) => ({ id: v.id, verse: v.verse, text: v.text })),
    });

    setAddedFeedback(refTitle);
    setTimeout(() => setAddedFeedback(''), 2500);
  };

  const projectVersesDirectly = (versesList: any[], targetBookName: string, targetChapter: number) => {
    if (!onProjectBibleItem || versesList.length === 0) return;
    const rangeStr = formatVerseNumbers(versesList.map((v) => Number(v.verse)));
    const refTitle = `${targetBookName} ${targetChapter}:${rangeStr}${
      activeVersion?.code ? ` (${activeVersion.code})` : ''
    }`;
    const combinedText = versesList
      .map((v) => (versesList.length > 1 ? `${v.verse} ${v.text}` : v.text))
      .join(' ');
    onProjectBibleItem({
      mode: 'live',
      itemType: 'bible',
      itemId:
        versesList.length === 1
          ? versesList[0].id
          : `picker-${versesList[0].id}-${versesList[versesList.length - 1].verse}`,
      title: refTitle,
      subtitle: activeVersion?.code ? `Biblia · ${activeVersion.code}` : 'Escritura',
      content: combinedText,
      reference: refTitle,
      sectionLabel:
        versesList.length === 1 ? `Versículo ${versesList[0].verse}` : `Versículos ${rangeStr}`,
      slideIndex: 0,
      totalSlides: 1,
      nextLabel: '',
      nextContent: '',
      backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
      mediaType: 'image',
    });
  };

  const handleActionOnReferenceOption = async (
    opt: BibleReferenceOption,
    action: 'add' | 'project'
  ) => {
    const busyId = `${opt.id}:${action}`;
    setActionBusyKey(busyId);
    try {
      handleOpenReferenceOption(opt);
      const { targetBook, chosen } = await resolveVersesForOption(opt);
      if (!targetBook || chosen.length === 0) {
        setChapterLoadError(
          `No se encontraron versículos cargados para ${opt.label}. Verifica tu conexión o agrega el versículo.`
        );
        return;
      }
      if (action === 'add') {
        await emitVerseSelectionToEvent(chosen, targetBook, opt.chapter);
      } else {
        projectVersesDirectly(chosen, targetBook.name, opt.chapter);
      }
    } finally {
      setActionBusyKey('');
    }
  };

  const handleOpenPhraseResult = (item: BiblePhraseSearchResult) => {
    const targetBook = versionBooks.find((b) => b.book_order === item.bookOrder);
    if (!targetBook) return;
    pendingSelectionRef.current = {
      bookOrder: item.bookOrder,
      chapter: item.chapter,
      verseStart: item.verse,
      verseEnd: item.verse,
    };
    setBookId(targetBook.id);
    setChapter(item.chapter);
    setVerseFilter('all');
    setSelectedVerseNums([item.verse]);
  };

  const handleAddPhraseResult = async (item: BiblePhraseSearchResult) => {
    const bookObj =
      versionBooks.find((b) => b.book_order === item.bookOrder) || {
        id: item.bookId,
        name: item.bookName,
      };
    await emitVerseSelectionToEvent(
      [{ id: item.id, verse: item.verse, text: item.text }],
      bookObj,
      item.chapter
    );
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
    await emitVerseSelectionToEvent(selectedVerses, activeBook, chapter);
    setSelectedVerseNums([]);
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
      await fetchChapter(versionId, bookId, chapter, false);
      if (onVerseCreated) await onVerseCreated();
      setSelectedVerseNums((prev) => (prev.includes(addedNum) ? prev : [...prev, addedNum]));
    } finally {
      setSavingVerse(false);
    }
  };

  const activeBorder = 'border-cyan-500 bg-cyan-500/15 text-white';

  return (
    <div className="space-y-3">
      {/* Version History & Offline Cache Pills */}
      <div className="rounded-lg border border-[#1E2942] bg-[#070B12] p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 mr-1 inline-flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
              Versiones:
            </span>
            {bibles.versions.map((v) => {
              const code = String(v.code || '').toUpperCase();
              const stats = statsByCode[code];
              const isSelected = v.id === versionId;
              const usedBefore = historyCodesSet.has(code);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => handleVersionChange(v.id)}
                  title={`${v.name} · ${stats?.cachedChapters || 0}/${TOTAL_BIBLE_CHAPTERS} cap. offline`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                    isSelected
                      ? 'border-cyan-500 bg-cyan-500/20 text-white'
                      : 'border-[#1E2942] bg-[#0E1420] text-slate-300 hover:text-white'
                  }`}
                >
                  <span>{v.code}</span>
                  {stats?.isComplete ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  ) : stats && stats.cachedChapters > 0 ? (
                    <span className="text-[10px] font-mono-tabular text-cyan-300">
                      {stats.percent}%
                    </span>
                  ) : usedBefore ? (
                    <span className="text-[10px] text-amber-300">Reciente</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isCloudModeEnabled() && (
              <button
                type="button"
                disabled={cloudSyncProgress?.status === 'syncing' || allCloudComplete}
                onClick={handleSyncAllBiblesToCloud}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                title="Sube las 4 versiones completas a Firebase Firestore"
              >
                <CloudUpload className="w-3 h-3" />
                {allCloudComplete
                  ? '4 Biblias en Firebase'
                  : `Subir 4 a Firebase${activeCloudStats ? ` (${activeCloudStats.cloudChapters}/${TOTAL_BIBLE_CHAPTERS})` : ''}`}
              </button>
            )}
            {activeVersion && !activeStats?.isComplete && (
              <button
                type="button"
                disabled={downloadProgress?.status === 'downloading'}
                onClick={() => handleDownloadVersion(activeVersion)}
                className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
              >
                <Download className="w-3 h-3" />
                Descargar {activeVersion.code} offline ({activeStats?.cachedChapters || 0}/{TOTAL_BIBLE_CHAPTERS})
              </button>
            )}
            {activeStats?.isComplete && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-300">
                <CheckCircle2 className="w-3 h-3" />
                {activeVersion?.code} 100% offline
              </span>
            )}
            {incompleteHistoryVersions.length > 1 && downloadProgress?.status !== 'downloading' && (
              <button
                type="button"
                onClick={handleDownloadUsedVersions}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                Descargar usadas ({incompleteHistoryVersions.length})
              </button>
            )}
          </div>
        </div>

        {cloudSyncProgress && (
          <div className="rounded-md border border-indigo-500/35 bg-[#0E1420] px-2.5 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-200 font-medium">
                {cloudSyncProgress.status === 'syncing' ? (
                  <>
                    Subiendo a Firebase ({cloudSyncProgress.versionIndex}/{cloudSyncProgress.totalVersions}){' '}
                    <strong className="text-indigo-300">{cloudSyncProgress.activeVersionCode}</strong> ·{' '}
                    {cloudSyncProgress.currentBookName} ({cloudSyncProgress.completedChaptersInVersion}/
                    {cloudSyncProgress.totalChaptersInVersion} cap.)
                  </>
                ) : cloudSyncProgress.status === 'completed' ? (
                  <span className="text-emerald-300">
                    4 Biblias guardadas en Firebase ({cloudSyncProgress.completedTotalChapters}/
                    {cloudSyncProgress.totalAllChapters} cap.).
                  </span>
                ) : cloudSyncProgress.status === 'cancelled' ? (
                  <span className="text-amber-300">
                    Carga pausada ({cloudSyncProgress.completedTotalChapters}/{cloudSyncProgress.totalAllChapters} cap.).
                  </span>
                ) : (
                  <span className="text-rose-300">{cloudSyncProgress.error}</span>
                )}
              </span>
              {cloudSyncProgress.status === 'syncing' ? (
                <button
                  type="button"
                  onClick={() => cloudSyncAbortRef.current?.abort()}
                  className="rounded px-2 py-0.5 border border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
                >
                  Cancelar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCloudSyncProgress(null)}
                  className="rounded px-2 py-0.5 text-slate-400 hover:text-white"
                >
                  Ocultar
                </button>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#070B12] overflow-hidden">
              <div
                className={`h-full transition-all ${
                  cloudSyncProgress.status === 'completed'
                    ? 'bg-emerald-400'
                    : cloudSyncProgress.status === 'error'
                    ? 'bg-rose-400'
                    : 'bg-indigo-400'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((cloudSyncProgress.completedTotalChapters / Math.max(1, cloudSyncProgress.totalAllChapters)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {downloadProgress && (
          <div className="rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-200 font-medium">
                {downloadProgress.status === 'downloading' ? (
                  <>
                    Descargando <strong className="text-cyan-300">{downloadProgress.versionCode}</strong> ·{' '}
                    {downloadProgress.currentBookName} ({downloadProgress.completedBooks}/
                    {downloadProgress.totalBooks} libros · {downloadProgress.completedChapters}/
                    {downloadProgress.totalChapters} cap.)
                  </>
                ) : downloadProgress.status === 'completed' ? (
                  <span className="text-emerald-300">
                    {downloadProgress.versionCode} lista offline ({downloadProgress.totalChapters} capítulos).
                  </span>
                ) : downloadProgress.status === 'cancelled' ? (
                  <span className="text-amber-300">
                    Descarga de {downloadProgress.versionCode} pausada ({downloadProgress.completedChapters}/
                    {downloadProgress.totalChapters} cap. guardados).
                  </span>
                ) : (
                  <span className="text-rose-300">{downloadProgress.error}</span>
                )}
              </span>

              <div className="flex items-center gap-1.5">
                {downloadProgress.status === 'downloading' ? (
                  <button
                    type="button"
                    onClick={handleCancelDownload}
                    className="rounded px-2 py-0.5 border border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
                  >
                    Cancelar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDownloadProgress(null)}
                    className="rounded px-2 py-0.5 text-slate-400 hover:text-white"
                  >
                    Ocultar
                  </button>
                )}
              </div>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#070B12] overflow-hidden">
              <div
                className={`h-full transition-all ${
                  downloadProgress.status === 'completed'
                    ? 'bg-emerald-400'
                    : downloadProgress.status === 'error'
                    ? 'bg-rose-400'
                    : 'bg-cyan-400'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((downloadProgress.completedChapters / downloadProgress.totalChapters) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Unified Smart Search (Reference/Book + Phrase Search) */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && referenceOptions.length > 0) {
                e.preventDefault();
                handleOpenReferenceOption(referenceOptions[0]);
              }
            }}
            placeholder="Buscar cita/libro (ej. Juan 3:16, Salmo 23, 1 Cor 13:4-7) o frase (ej. de tal manera)..."
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-8 pr-8 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
              title="Limpiar búsqueda"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Smart Search Results Panel */}
        {searchQuery.trim().length > 0 && (
          <div className="rounded-lg border border-cyan-500/30 bg-[#070B12] p-2.5 space-y-2.5 max-h-64 overflow-y-auto">
            {/* Reference & Book Options */}
            {referenceOptions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                  Citas y libros coincidentes
                </div>
                <div className="space-y-1">
                  {referenceOptions.map((opt) => (
                    <div
                      key={opt.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenReferenceOption(opt)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="text-xs font-semibold text-white truncate">{opt.label}</div>
                        <div className="text-[10px] text-slate-400">
                          {opt.testament} · Cap. {opt.chapter} de {opt.chaptersCount}
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenReferenceOption(opt)}
                          className="rounded px-2 py-1 text-[11px] border border-[#1E2942] text-slate-200 hover:text-white"
                        >
                          Abrir
                        </button>
                        {onProjectBibleItem && (
                          <button
                            type="button"
                            disabled={actionBusyKey === `${opt.id}:project`}
                            onClick={() => handleActionOnReferenceOption(opt, 'project')}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/30"
                          >
                            <Play className="w-3 h-3" />
                            Proyectar
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={actionBusyKey === `${opt.id}:add`}
                          onClick={() => handleActionOnReferenceOption(opt, 'add')}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                        >
                          {actionBusyKey === `${opt.id}:add` ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plus className="w-3 h-3" />
                          )}
                          Agregar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Phrase Results */}
            {searchQuery.trim().length >= 2 && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                  <span className="font-bold uppercase tracking-wider text-amber-300 inline-flex items-center gap-1.5">
                    {searchingPhrases && <Loader2 className="w-3 h-3 animate-spin" />}
                    Coincidencias por frase ({phraseResults.length} · {searchedChaptersCount}/
                    {TOTAL_BIBLE_CHAPTERS} cap. en caché {activeVersion?.code})
                  </span>
                  {activeVersion && !activeStats?.isComplete && (
                    <button
                      type="button"
                      onClick={() => handleDownloadVersion(activeVersion)}
                      className="text-cyan-300 hover:underline font-medium"
                    >
                      Descargar {activeVersion.code} completa para buscar los 66 libros
                    </button>
                  )}
                </div>

                {phraseResults.length === 0 && !searchingPhrases ? (
                  <div className="text-[11px] text-slate-400 py-1">
                    Sin coincidencias de frase en los capítulos descargados de {activeVersion?.code}.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {phraseResults.map((res) => (
                      <div
                        key={res.id}
                        className="rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-2 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-cyan-300">
                            {res.bookName} {res.chapter}:{res.verse} · {res.versionCode}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenPhraseResult(res)}
                              className="rounded px-2 py-0.5 text-[10px] border border-[#1E2942] text-slate-300 hover:text-white"
                            >
                              Ir al cap.
                            </button>
                            {onProjectBibleItem && (
                              <button
                                type="button"
                                onClick={() =>
                                  projectVersesDirectly(
                                    [{ id: res.id, verse: res.verse, text: res.text }],
                                    res.bookName,
                                    res.chapter
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold bg-cyan-500/20 border border-cyan-500/40 text-cyan-200"
                              >
                                <Play className="w-2.5 h-2.5" />
                                Proyectar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleAddPhraseResult(res)}
                              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                            >
                              <Plus className="w-2.5 h-2.5" />
                              Agregar
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed">
                          {splitBibleHighlightSegments(res.text, searchQuery).map((seg, idx) =>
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
                          )}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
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
            {bibles.versions.map((v) => {
              const st = statsByCode[String(v.code || '').toUpperCase()];
              return (
                <option key={v.id} value={v.id}>
                  {v.code} — {v.name}
                  {st?.isComplete ? ' (Offline 100%)' : st?.cachedChapters ? ` (${st.percent}%)` : ''}
                </option>
              );
            })}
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
              setChapterLoadError('');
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
              setChapterLoadError('');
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
            Selecciona uno o más versículos de{' '}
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

      {chapterLoadError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>{chapterLoadError}</span>
          {versionId && bookId && (
            <button
              type="button"
              onClick={() => fetchChapter(versionId, bookId, chapter, true)}
              className="inline-flex items-center gap-1 rounded px-2.5 py-1 border border-amber-400/40 bg-amber-500/20 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              <RefreshCw className="w-3 h-3" />
              Reintentar descarga
            </button>
          )}
        </div>
      )}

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
            <span>Este capítulo no tiene versículos cargados todavía en caché local.</span>
            <div className="flex items-center gap-2">
              {versionId && bookId && (
                <button
                  type="button"
                  onClick={() => fetchChapter(versionId, bookId, chapter, true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 font-semibold"
                >
                  <RefreshCw className="w-3 h-3" />
                  Reintentar descarga
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowQuickAdd(true)}
                className="px-2.5 py-1 rounded-md border border-[#1E2942] bg-[#0E1420] text-slate-200 font-semibold"
              >
                + Agregar versículo a Cap. {chapter}
              </button>
            </div>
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
            <span className="text-slate-400">
              Marca uno o más versículos para añadirlos al evento o proyectarlos en vivo.
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onProjectBibleItem && (
            <button
              type="button"
              disabled={selectedVerses.length === 0 || !activeBook}
              onClick={() =>
                activeBook && projectVersesDirectly(selectedVerses, activeBook.name, chapter)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Proyectar
            </button>
          )}
          <button
            type="button"
            disabled={selectedVerses.length === 0}
            onClick={handleAddSelected}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Agregar {selectedVerses.length > 1 ? `${selectedVerses.length} versículos` : 'versículo'}
          </button>
        </div>
      </div>
    </div>
  );
};
