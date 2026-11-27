/**
 * App — Repo Discovery's screen (doc 223 §4): the keyword lines beside a deck
 * of repositories shown one at a time, and the list of the kept ones.
 *
 * Three states everywhere (rule 11): the saved state is loading, failed, or
 * there; the read is running, failed, or there. A state that failed to load
 * is never written over. A read is reused from this viewer's cache for 15
 * minutes with the same lines and settings, so reopening the window does not
 * spend the anonymous search quota (10 a minute) again.
 *
 * Lot 3 (doc 223 §5): a kept repository is written to the app's sandbox
 * vault, rewritten when its note changes, forgotten when it is removed or
 * undone. The two questions to the memory are one model call per click.
 *
 * Lot 4 (doc 223 §4.5): the host's background watch is declared on opening
 * and again whenever the lines, the follows or the watch settings change;
 * Enter keeps a repository and follows its releases.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RepoCard } from './lib/card';
import { advicePrompt, keywordProposals, keywordsPrompt, parseAnswer, type AskState, type ProposalState } from './lib/advice';
import { chronicleFor } from './lib/memory';
import { createMemorySync, removeKept, type ForgetReport } from './lib/memorySync';
import { WATCH_INTERVAL_MIN, WATCH_PAGE, nextWatchDates, planWatch, readArrivals, shownStatus } from './lib/watch';
import { clicksOnEnter, keyAction, typingIn, type ScreenView } from './lib/keys';
import { invoke } from './host';
import { useI18n } from './i18n/useI18n';
import { formatTime } from './lib/format';
import { codeOf, hostText, readSources } from './lib/load';
import { browserStore, loadCachedRead, readFingerprint, storeCachedRead, type CachedRead } from './lib/readCache';
import { readmeCandidates, readmeExcerpt } from './lib/readme';
import { parseKeywordLines } from './lib/search';
import { deckFor, readFailed, snapshotFor } from './lib/session';
import {
  FOLLOWED_CAP,
  HOST_TIMEOUT_MS,
  NOTE_MAX_CHARS,
  REMOVE_UNDO_MS,
  createSaver,
  isFollowed,
  keptOf,
  loadSaved,
  readSettings,
  withKept,
  withModelAnswer,
  withNote,
  withPassed,
  withoutDecision,
  withFollow,
  withoutFollow,
  type KeptRepo,
  type Saved,
  type Settings,
} from './lib/store';
import { IconFollow, IconKeep, IconPass, IconRefresh, IconUndo } from './ui/icons';
import { KeptList } from './ui/KeptList';
import { KeywordsPanel } from './ui/KeywordsPanel';
import { RepoCardView, type ReadmeState } from './ui/RepoCardView';
import { WatchView, type WatchInfo } from './ui/WatchView';

type View = ScreenView;

const sleep = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

/** What the question about a kept repository is asked with: the list keeps no topics. */
function cardOfKept(k: KeptRepo): RepoCard {
  return {
    fullName: k.fullName, url: `https://github.com/${k.fullName}`, description: k.description, language: k.language,
    license: k.license, stars: k.stars, forks: null, openIssues: null, createdAt: null, pushedAt: null, topics: [],
    archived: null, fork: null, homepage: null, source: 'search', velocity: k.velocity, offFilter: null,
  };
}

/** The follow a new one pushed out (FOLLOWED_CAP), to be said; null when none left. */
function droppedFollow(before: Saved, after: Saved): string | null {
  const kept = new Set(after.followed.map(n => n.toLowerCase()));
  return before.followed.find(n => !kept.has(n.toLowerCase())) ?? null;
}

export default function App() {
  const { lang, t } = useI18n();
  const [view, setViewState] = useState<View>('explore');

  const [saved, setSaved] = useState<Saved | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [stateTry, setStateTry] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [passedTrimmed, setPassedTrimmed] = useState(false);
  const savedRef = useRef<Saved | null>(null);
  const saver = useMemo(() => createSaver(invoke), []);

  const [draft, setDraft] = useState('');
  const [read, setRead] = useState<CachedRead | null>(null);
  const [readFp, setReadFp] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const started = useRef(false);

  const [undo, setUndo] = useState<string[]>([]);
  const [front, setFront] = useState<string | null>(null);
  const [readmes, setReadmes] = useState<Record<string, ReadmeState>>({});
  const [linkError, setLinkError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [advice, setAdvice] = useState<Record<string, AskState>>({});
  const [proposals, setProposals] = useState<ProposalState>({ status: 'idle' });
  const [forgetLeft, setForgetLeft] = useState<ForgetReport | null>(null);
  const [followDropped, setFollowDropped] = useState<string | null>(null);
  const [answerCut, setAnswerCut] = useState(false);
  const [watchInfo, setWatchInfo] = useState<WatchInfo>({ status: 'loading' });
  const watchChain = useRef<Promise<void>>(Promise.resolve());
  // The chronicle is written in the language of the screen at write time.
  const words = useRef({ lang, t });
  words.current = { lang, t };

  // A notice is about the gesture just made: it goes when the screen changes.
  const setView = useCallback((v: View) => {
    setViewState(v);
    setFollowDropped(null);
    setAnswerCut(false);
  }, []);

  // ── the saved state ─────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;
    loadSaved(invoke)
      .then(s => {
        if (!alive) return;
        savedRef.current = s;
        setSaved(s);
        setDraft(s.keywords);
        setStateError(null);
      })
      .catch(err => {
        console.error('[mnemo-repo-discovery] state not read', err);
        if (alive) setStateError(codeOf(err));
      });
    return () => {
      alive = false;
    };
  }, [stateTry]);

  const commit = useCallback(
    (next: Saved) => {
      savedRef.current = next;
      setSaved(next);
      void saver.save(next).then(() => {
        setSaveError(saver.error());
        setPassedTrimmed(saver.trimmed() === 'passed');
      });
    },
    [saver],
  );

  // ── the sandbox vault ───────────────────────────────────────────────
  const memory = useMemo(
    () => createMemorySync({
      invoke,
      getSaved: () => savedRef.current,
      commit,
      chronicle: k => chronicleFor(k, words.current.lang, words.current.t),
    }),
    [commit],
  );
  const drainForget = useCallback(() => {
    void memory.drain().then(r => setForgetLeft(r.left > 0 ? r : null));
  }, [memory]);
  // A write may queue an older chronicle (a rewritten note) or one that landed
  // after an undo: the queue is emptied as soon as the write is done.
  const syncKept = useCallback((name: string) => {
    void memory.sync(name).then(() => {
      if (savedRef.current?.toForget.length) drainForget();
    });
  }, [memory, drainForget]);

  // ── the background watch (lot 4) ────────────────────────────────────
  // One registration at a time; each reads the newest state when it runs.
  // `unregister` is set only when the person turns the watch off: at an
  // opening with the watch off there is nothing to undo, and the call would
  // ask for the watch permission again at every opening.
  const syncWatch = useCallback((unregister = false) => {
    watchChain.current = watchChain.current.then(async () => {
      const s = savedRef.current;
      if (!s) return;
      if (!s.settings.watch) {
        if (unregister) {
          try {
            await invoke('watch.unregister');
          } catch (err) {
            console.warn('[mnemo-repo-discovery] watch not unregistered', err);
            setWatchInfo({ status: 'error', code: codeOf(err) });
            return;
          }
        }
        setWatchInfo({ status: 'off' });
        return;
      }
      try {
        const lines = parseKeywordLines(s.keywords).lines;
        const followedSet = new Set(s.followed.map(n => n.toLowerCase()));
        const before = readArrivals(await invoke('watch.inbox'), followedSet, lines);
        const dates = nextWatchDates(s.watchDates, Date.now(), before.status);
        const plan = planWatch({ lines, minStars: s.settings.minStars, followed: s.followed, dates });
        await invoke('watch.register', { targets: plan.targets, intervalMin: WATCH_INTERVAL_MIN, notify: true });
        const latest = savedRef.current ?? s;
        if (JSON.stringify(latest.watchDates) !== JSON.stringify(dates)) commit({ ...latest, watchDates: dates });
        const after = readArrivals(await invoke('watch.inbox'), followedSet, lines);
        // The error of the last pass, even when this registration made the host forget it.
        setWatchInfo({ status: 'ok', arrivals: after.arrivals, watch: shownStatus(after.status, dates.failed), plan });
      } catch (err) {
        console.error('[mnemo-repo-discovery] watch not registered', err);
        setWatchInfo({ status: 'error', code: codeOf(err) });
      }
    });
    return watchChain.current;
  }, [commit]);

  const markSeen = async (ids: string[]) => {
    try {
      await invoke('watch.clearInbox', { ids });
      const s = savedRef.current;
      const followedSet = new Set((s?.followed ?? []).map(n => n.toLowerCase()));
      const after = readArrivals(await invoke('watch.inbox'), followedSet, parseKeywordLines(s?.keywords ?? '').lines);
      const status = shownStatus(after.status, s?.watchDates?.failed);
      setWatchInfo(w => (w.status === 'ok' ? { ...w, arrivals: after.arrivals, watch: status ?? w.watch } : w));
    } catch (err) {
      console.error('[mnemo-repo-discovery] arrivals not cleared', err);
      setWatchInfo({ status: 'error', code: codeOf(err) });
    }
  };

  // ── one read of GitHub ──────────────────────────────────────────────
  const runRead = useCallback(
    (s: Saved): Promise<void> => {
      if (inFlight.current) return inFlight.current;
      const { lines } = parseKeywordLines(s.keywords);
      const fp = readFingerprint(lines, s.settings);
      setReading(true);
      setReadError(null);
      const p = readSources(
        { fetchText: url => hostText(invoke, url), sleep, now: Date.now },
        { lines, settings: s.settings, history: s.history },
      )
        .then(r => {
          storeCachedRead(browserStore(), fp, r);
          const { history, ...rest } = r;
          setRead(rest);
          setReadFp(fp);
          setNow(Date.now());
          const latest = savedRef.current ?? s;
          commit({ ...latest, history });
        })
        .catch(err => {
          console.error('[mnemo-repo-discovery] read failed', err);
          setReadError(codeOf(err));
        })
        .finally(() => {
          inFlight.current = null;
          setReading(false);
        });
      inFlight.current = p;
      return p;
    },
    [commit],
  );

  // First read once the state is there: the cached one when it still answers.
  useEffect(() => {
    if (!saved || started.current) return;
    started.current = true;
    // Chronicles an earlier opening could not forget are tried again.
    if (saved.toForget.length) drainForget();
    void syncWatch();
    const { lines } = parseKeywordLines(saved.keywords);
    const fp = readFingerprint(lines, saved.settings);
    const cached = loadCachedRead(browserStore(), fp, Date.now());
    if (cached) {
      setRead(cached);
      setReadFp(fp);
    } else {
      void runRead(saved);
    }
  }, [saved, runRead, drainForget, syncWatch]);

  // ── the deck ────────────────────────────────────────────────────────
  const deck = useMemo(() => (read && saved ? deckFor(read, saved, front) : []), [read, saved, front]);
  const current = deck[0] ?? null;

  const pass = useCallback(() => {
    const s = savedRef.current;
    if (!s || !current) return;
    commit(withPassed(s, current.fullName));
    setUndo(u => [...u, current.fullName]);
    setFront(null);
  }, [commit, current]);

  const keep = useCallback(() => {
    const s = savedRef.current;
    if (!s || !current || !read) return;
    const by = read.matchedBy[current.fullName.toLowerCase()] ?? [];
    commit(withKept(s, snapshotFor(current, by, Date.now())));
    syncKept(current.fullName);
    setUndo(u => [...u, current.fullName]);
    setFront(null);
  }, [commit, current, read, syncKept]);

  /** Enter: keep the repository and follow its releases. */
  const follow = useCallback(() => {
    const s = savedRef.current;
    if (!s || !current || !read) return;
    const by = read.matchedBy[current.fullName.toLowerCase()] ?? [];
    const next = withFollow(withKept(s, snapshotFor(current, by, Date.now())), current.fullName);
    setFollowDropped(droppedFollow(s, next));
    commit(next);
    syncKept(current.fullName);
    void syncWatch();
    setUndo(u => [...u, current.fullName]);
    setFront(null);
  }, [commit, current, read, syncKept, syncWatch]);

  const undoLast = useCallback(() => {
    const s = savedRef.current;
    const name = undo[undo.length - 1];
    if (!s || !name) return;
    if (keptOf(s, name)) {
      // An undone keep takes its chronicle out of memory too, and its follow.
      const followed = isFollowed(s, name);
      commit(withoutFollow(removeKept(s, name, withoutDecision), name));
      drainForget();
      if (followed) void syncWatch();
    } else {
      commit(withoutDecision(s, name));
    }
    setUndo(u => u.slice(0, -1));
    setFront(name);
    setView('explore');
  }, [commit, undo, drainForget, syncWatch, setView]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = keyAction(e, view, typingIn(e.target), clicksOnEnter(e.target));
      if (!action) return;
      e.preventDefault();
      if (action === 'undo') undoLast();
      else if (action === 'pass') pass();
      else if (action === 'keep') keep();
      else follow();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, pass, keep, follow, undoLast]);

  // ── the README of the card on top ───────────────────────────────────
  // One request chain per repository: a Set, not the state, guards it, since
  // StrictMode runs the effect twice before the first state update lands.
  const currentName = current?.fullName ?? null;
  const readmeAsked = useRef(new Set<string>());
  const [readmeTry, setReadmeTry] = useState(0);
  const retryReadme = useCallback(() => {
    if (!currentName) return;
    readmeAsked.current.delete(currentName);
    setReadmeTry(n => n + 1);
  }, [currentName]);
  useEffect(() => {
    if (!currentName || readmeAsked.current.has(currentName)) return;
    readmeAsked.current.add(currentName);
    setReadmes(m => ({ ...m, [currentName]: { status: 'loading' } }));
    void (async () => {
      let state: ReadmeState = { status: 'none' };
      for (const url of readmeCandidates(currentName)) {
        try {
          const text = readmeExcerpt(await hostText(invoke, url));
          state = text ? { status: 'ok', text } : { status: 'none' };
          break;
        } catch (err) {
          const code = codeOf(err);
          if (/HTTP_404/.test(code)) continue;
          console.warn('[mnemo-repo-discovery] README not read', currentName, code);
          state = { status: 'error', code };
          break;
        }
      }
      // Kept even when the card moved on: the README was paid for in requests.
      setReadmes(m => ({ ...m, [currentName]: state }));
    })();
  }, [currentName, readmeTry]);

  // ── links ───────────────────────────────────────────────────────────
  const open = useCallback(async (url: string) => {
    setLinkError(null);
    try {
      await invoke('shell.openExternal', { url }, HOST_TIMEOUT_MS);
    } catch (err) {
      console.error('[mnemo-repo-discovery] link not opened', err);
      setLinkError(codeOf(err));
    }
  }, []);

  // ── the kept list and memory ────────────────────────────────────────
  // A removal waits REMOVE_UNDO_MS with « Undo » on screen, then happens.
  const [removing, setRemoving] = useState<string[]>([]);
  const removeTimers = useRef(new Map<string, number>());
  const removeFromList = (name: string) => {
    const s = savedRef.current;
    if (!s) return;
    const followed = isFollowed(s, name);
    commit(withoutFollow(removeKept(s, name, withoutDecision), name));
    setUndo(u => u.filter(n => n.toLowerCase() !== name.toLowerCase()));
    drainForget();
    if (followed) void syncWatch();
  };
  const removeNow = useRef(removeFromList);
  removeNow.current = removeFromList;

  const askRemove = (name: string) => {
    const key = name.toLowerCase();
    if (removeTimers.current.has(key)) return;
    // The keep this removal is about: if it is undone, or the repository is
    // kept or passed again within the delay, the removal no longer applies.
    const asked = savedRef.current ? keptOf(savedRef.current, name)?.keptAt : undefined;
    setRemoving(r => [...r, name]);
    removeTimers.current.set(key, window.setTimeout(() => {
      removeTimers.current.delete(key);
      setRemoving(r => r.filter(n => n.toLowerCase() !== key));
      const s = savedRef.current;
      const still = s ? keptOf(s, name) : undefined;
      if (still && still.keptAt === asked) removeNow.current(name);
    }, REMOVE_UNDO_MS));
  };
  const cancelRemove = (name: string) => {
    const key = name.toLowerCase();
    const timer = removeTimers.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    removeTimers.current.delete(key);
    setRemoving(r => r.filter(n => n.toLowerCase() !== key));
  };
  // Closing the window during the delay cancels the removal: the host stops
  // the page without unmounting React, and a state write from a page being
  // torn down is not reliable. Nothing is lost that way; the timers go here.
  useEffect(() => {
    const timers = removeTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const toggleFollow = (name: string) => {
    const s = savedRef.current;
    if (!s) return;
    const following = !isFollowed(s, name);
    const next = following ? withFollow(s, name) : withoutFollow(s, name);
    // Only a new follow can push one out; an unfollow is the person's own act.
    setFollowDropped(following ? droppedFollow(s, next) : null);
    commit(next);
    void syncWatch();
  };

  const changeNote = (name: string, note: string) => {
    const s = savedRef.current;
    if (!s) return;
    commit(withNote(s, name, note));
    syncKept(name);
  };

  // ── the two questions to the memory: one model call per click ───────
  const ask = async (key: string, card: RepoCard, readme: string | null) => {
    setAdvice(m => ({ ...m, [key]: { status: 'loading' } }));
    try {
      const parsed = parseAnswer(await invoke('mnemosyne.query', { query: advicePrompt(card, readme, lang) }));
      setAdvice(m => ({ ...m, [key]: parsed.ok ? { status: 'ok', answer: parsed.answer } : { status: 'error', code: parsed.code } }));
    } catch (err) {
      console.error('[mnemo-repo-discovery] question not answered', err);
      setAdvice(m => ({ ...m, [key]: { status: 'error', code: codeOf(err) } }));
    }
  };
  const readmeText = (name: string): string | null => {
    const r = readmes[name];
    return r?.status === 'ok' ? r.text : null;
  };

  /**
   * A model answer is kept on an explicit click, apart from the note: it was
   * fed by a stranger's README, so it stays out of the chronicle (doc 223 §17,
   * choice 5). Nothing is written to memory, so nothing is synced.
   */
  const keepAnswer = (k: KeptRepo, text: string) => {
    const s = savedRef.current;
    if (!s) return;
    // Kept capped like the note; a cut answer is said, never silent.
    setAnswerCut(text.trim().length > NOTE_MAX_CHARS);
    commit(withModelAnswer(s, k.fullName, text));
  };

  const propose = async () => {
    setProposals({ status: 'loading' });
    try {
      const parsed = parseAnswer(await invoke('mnemosyne.query', { query: keywordsPrompt() }));
      if (!parsed.ok) {
        setProposals({ status: 'error', code: parsed.code });
        return;
      }
      const lines = keywordProposals(parsed.answer.text, parseKeywordLines(draft).lines);
      setProposals({ status: 'ok', lines, picked: [], sources: parsed.answer.sources });
    } catch (err) {
      console.error('[mnemo-repo-discovery] no keyword proposal', err);
      setProposals({ status: 'error', code: codeOf(err) });
    }
  };
  const togglePick = (line: string) =>
    setProposals(p => (p.status === 'ok'
      ? { ...p, picked: p.picked.includes(line) ? p.picked.filter(l => l !== line) : [...p.picked, line] }
      : p));
  /** Added to the field only: nothing is searched until the person presses Search. */
  const addPicked = () => {
    if (proposals.status !== 'ok' || proposals.picked.length === 0) return;
    // Appended to the field as written: re-reading it would drop the lines past the tenth.
    const base = draft.replace(/\s+$/, '');
    setDraft([base, ...proposals.picked].filter(Boolean).join('\n'));
    setProposals({ ...proposals, lines: proposals.lines.filter(l => !proposals.picked.includes(l)), picked: [] });
  };

  // ── keywords and settings ───────────────────────────────────────────
  const draftFp = saved ? readFingerprint(parseKeywordLines(draft).lines, saved.settings) : null;
  const applyHot = !!draftFp && draftFp !== readFp;

  const apply = () => {
    const s = savedRef.current;
    if (!s || reading) return;
    const next = { ...s, keywords: draft };
    commit(next);
    void runRead(next);
    void syncWatch();
  };

  // Clamped here, not only when the state is read back: a cleared field must
  // never store a 0-day window.
  const changeSettings = (settings: Settings) => {
    const s = savedRef.current;
    if (!s) return;
    const next = readSettings(settings);
    commit({ ...s, settings: next });
    // The watch's URLs carry the star floor; the switch turns it on or off.
    if (next.watch !== s.settings.watch || next.minStars !== s.settings.minStars) void syncWatch(!next.watch);
  };

  // ── screen ──────────────────────────────────────────────────────────
  if (!saved) {
    return (
      <div className="rd-root">
        {stateError ? (
          <div className="surface empty">
            <h2>{t('state.failed')}</h2>
            <span className="lab danger-ink">{stateError}</span>
            <button type="button" onClick={() => setStateTry(n => n + 1)}>{t('read.retry')}</button>
          </div>
        ) : (
          <div className="surface empty"><span className="lab reading">{t('state.loading')}</span></div>
        )}
      </div>
    );
  }

  const failed = read ? readFailed(read) : false;

  return (
    <div className="rd-root">
      <header className="surface bar">
        <h1>{t('app.title')}</h1>
        <div className="segmented" role="tablist">
          <button type="button" role="tab" aria-selected={view === 'explore'} className={view === 'explore' ? 'chosen' : ''} onClick={() => setView('explore')}>
            {t('tab.explore')}
          </button>
          <button type="button" role="tab" aria-selected={view === 'kept'} className={view === 'kept' ? 'chosen' : ''} onClick={() => setView('kept')}>
            {t('tab.kept', { n: saved.kept.length })}
          </button>
          <button type="button" role="tab" aria-selected={view === 'watch'} className={view === 'watch' ? 'chosen' : ''} onClick={() => { setView('watch'); void syncWatch(); }}>
            {watchInfo.status === 'ok' ? t('tab.watch', { n: watchInfo.arrivals.length }) : t('tab.watchPlain')}
          </button>
        </div>
        <div className="read">
          {reading ? (
            <span className="lab reading">{t('read.loading')}</span>
          ) : read ? (
            <span className="lab">{t('read.at', { time: formatTime(lang, read.at) })}</span>
          ) : null}
          <button type="button" className="icon-btn" onClick={() => void runRead(saved)} disabled={reading} title={t('read.again')} aria-label={t('read.again')}>
            <IconRefresh />
          </button>
        </div>
      </header>

      {saveError && <p className="notice" role="alert">{saveError === 'TOO_LARGE' ? t('save.full') : t('save.failed', { code: saveError })}</p>}
      {linkError && <p className="notice" role="alert">{t('link.failed', { code: linkError })}</p>}
      {passedTrimmed && !saveError && <p className="notice" role="alert">{t('save.passedTrimmed')}</p>}
      {answerCut && <p className="notice" role="alert">{t('advice.cut', { n: NOTE_MAX_CHARS })}</p>}
      {followDropped && <p className="notice" role="alert">{t('follow.dropped', { name: followDropped, n: FOLLOWED_CAP })}</p>}
      {forgetLeft && (
        <p className="notice" role="alert">
          {t('memory.toForget', { n: forgetLeft.left })}
          {forgetLeft.code ? ` · ${forgetLeft.code}` : ''}{' '}
          <button type="button" onClick={drainForget}>{t('memory.forgetRetry')}</button>
        </p>
      )}

      {view === 'watch' ? (
        <WatchView
          info={watchInfo}
          wideLines={(read?.lines ?? []).filter(l => l.total !== null && l.total > WATCH_PAGE).map(l => l.line)}
          lang={lang}
          t={t}
          onSeen={ids => void markSeen(ids)}
          onOpen={url => void open(url)}
        />
      ) : view === 'kept' ? (
        <KeptList
          kept={saved.kept}
          lang={lang}
          t={t}
          onOpen={url => void open(url)}
          onNote={changeNote}
          onRemove={askRemove}
          removing={removing}
          onCancelRemove={cancelRemove}
          onRetryMemory={syncKept}
          advice={advice}
          onAsk={k => void ask(k.fullName.toLowerCase(), cardOfKept(k), readmeText(k.fullName))}
          onKeepAnswer={keepAnswer}
          followed={saved.followed}
          unwatched={watchInfo.status === 'ok' && watchInfo.plan ? watchInfo.plan.unwatchedFollowed : []}
          onToggleFollow={toggleFollow}
        />
      ) : (
        <div className="explore">
          <div className="deck">
            {!read && reading && (
              <div className="surface empty"><span className="lab reading">{t('read.loading')}</span></div>
            )}
            {!reading && (readError || failed) && (
              <div className="surface empty" role="alert">
                <h2>{t('read.failed')}</h2>
                {readError && <span className="lab danger-ink">{readError}</span>}
                <button type="button" onClick={() => void runRead(saved)}>{t('read.retry')}</button>
              </div>
            )}
            {read && !failed && (
              <>
                <div className="deck-head">
                  <span className="lab info-ink num">{t('deck.left', { n: deck.length })}</span>
                  <span className="lab">{t('deck.keys')}</span>
                </div>
                {current ? (
                  <RepoCardView
                    key={current.fullName}
                    card={current}
                    matchedBy={read.matchedBy[current.fullName.toLowerCase()] ?? []}
                    readme={readmes[current.fullName]}
                    lang={lang}
                    t={t}
                    now={now}
                    onPass={pass}
                    onKeep={keep}
                    onOpen={url => void open(url)}
                    onRetryReadme={retryReadme}
                    advice={advice[current.fullName.toLowerCase()]}
                    onAsk={() => void ask(current.fullName.toLowerCase(), current, readmeText(current.fullName))}
                  />
                ) : (
                  <div className="surface empty">
                    <h2>{t('deck.empty')}</h2>
                    <span className="lab">{t('deck.emptyHint')}</span>
                  </div>
                )}
                <div className="gestures">
                  <button type="button" className="pass" onClick={pass} disabled={!current}>
                    <IconPass />
                    {t('action.pass')}
                  </button>
                  <button type="button" onClick={undoLast} disabled={undo.length === 0} title={t('action.undo')} aria-label={t('action.undo')} className="icon-btn">
                    <IconUndo />
                  </button>
                  <button type="button" onClick={follow} disabled={!current} title={t('action.follow')}>
                    <IconFollow />
                    {t('action.follow')}
                  </button>
                  <button type="button" className="primary" onClick={keep} disabled={!current}>
                    <IconKeep />
                    {t('action.keep')}
                  </button>
                </div>
              </>
            )}
          </div>
          <KeywordsPanel
            t={t}
            draft={draft}
            onDraft={setDraft}
            onApply={apply}
            applyHot={applyHot}
            busy={reading}
            lines={read?.lines ?? null}
            trending={read?.trending ?? null}
            settings={saved.settings}
            onSettings={changeSettings}
            proposals={proposals}
            onPropose={() => void propose()}
            onTogglePick={togglePick}
            onAddPicked={addPicked}
          />
        </div>
      )}
    </div>
  );
}
