// The files of the conversation's folder in the panel: the tree, and the ones
// open in the editor. What is open is in code_files.ts.

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { CodeFiles, matchNames, useCodeFiles, type FileChange, type OpenFile } from './code_files.js';
import {
  ChevronDownIcon, ChevronRightIcon, CloseIcon, QuoteIcon, SaveIcon, SearchTextIcon, ShrinkIcon, SpinnerIcon, TreeIcon, WarningIcon, WidenIcon,
} from './icons.js';
import { quoted } from './terminal_keys.js';
import { usePhone, useTouch } from './use_narrow.js';
import { useWindowFocus } from './use_window_focus.js';

const CHECK_MS = 3000;
/** Under this width the tree takes the editor's place; as in styles.css. */
const SIDE_BY_SIDE = 560;

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export function CodeTab({ files, hidden, refresh, wide, onWide, onQuote }: {
  files: CodeFiles;
  hidden: boolean;
  /** Changes when the agent may have changed something. */
  refresh: string;
  wide: boolean;
  /** Absent where the panel covers the chat already. */
  onWide?: (wide: boolean) => void;
  onQuote: (text: string) => void;
}) {
  const { t } = useTranslation();
  useCodeFiles(files);
  const wrap = usePhone();
  const touch = useTouch();
  const focused = useWindowFocus();
  const box = useRef<HTMLDivElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const [tree, setTree] = useState(true);
  const [query, setQuery] = useState('');
  const changes = files.changes?.files;
  const inChanges = files.view === 'changes' && Boolean(changes);
  // One put back, or that has nothing different, would only be confusing there.
  const active = !inChanges || files.active?.dirty || files.changeOf(files.active) ? files.active : undefined;
  const shown = !hidden && focused;

  useEffect(() => {
    if (hidden) return;
    void files.refreshTree();
    void files.check(wrap);
  }, [files, hidden, refresh]);

  useEffect(() => {
    if (!shown) return;
    void files.check(wrap);
    const timer = setInterval(() => void files.check(wrap), CHECK_MS);
    return () => clearInterval(timer);
  }, [files, shown, wrap]);

  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const sizes = new ResizeObserver(([{ contentRect: { width } }]) => width > 0 && setNarrow(width < SIDE_BY_SIDE));
    sizes.observe(box.current!);
    return () => sizes.disconnect();
  }, []);
  // The tree would cover a file opened from the chat, or the one in use when the panel shrinks.
  const activeKey = files.activeKey;
  useEffect(() => {
    if (activeKey && narrow) setTree(false);
    box.current?.querySelector('.code-tab__file--on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeKey, narrow, active?.kind]);

  const showTree = () => {
    // Now, or the first letters typed would end in the file.
    flushSync(() => {
      setTree(true);
      files.setView('files');
    });
    filter.current?.focus();
  };
  const open = (path: string) => {
    if (narrow) setTree(false);
    void files.show(path, undefined, wrap).then(() => {
      if (!touch) files.active?.buffer?.focus();
    });
  };
  const matches = query.trim() ? matchNames(files.names ?? [], query) : null;

  const branch = (folder: string, depth: number) =>
    files.folders.get(folder)?.map((entry) => {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      const expanded = files.expanded.has(path);
      return (
        <div key={path}>
          <button
            className={`code-tab__entry${entry.ignored ? ' code-tab__entry--ignored' : ''}${active?.path === path && active.dir === files.dir ? ' code-tab__entry--on' : ''}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            aria-expanded={entry.dir ? expanded : undefined}
            title={path}
            onClick={() => (entry.dir ? files.toggleFolder(path) : open(path))}
          >
            {entry.dir ? expanded ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} /> : <span className="code-tab__no-chevron" />}
            <span>{entry.name}</span>
          </button>
          {entry.dir && expanded && branch(path, depth + 1)}
        </div>
      );
    });

  return (
    <div
      className={`code-tab${tree || !active ? ' code-tab--tree' : ''}`}
      hidden={hidden}
      ref={box}
      onKeyDown={(e) => {
        // Not the browser's print: nobody prints from here.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
          e.preventDefault();
          showTree();
        }
      }}
    >
      <div className="code-tab__bar">
        <button
          className={`code-tab__btn${tree || !active ? ' code-tab__btn--on' : ''}`}
          title={t(tree ? 'code.hideFiles' : 'code.showFiles')}
          aria-label={t(tree ? 'code.hideFiles' : 'code.showFiles')}
          aria-pressed={tree}
          disabled={!active}
          onClick={() => setTree(!tree)}
        >
          <TreeIcon size={15} />
        </button>
        <div className="code-tab__files">
          {files.files.map((f) => (
            <div key={CodeFiles.key(f)} className={`code-tab__file${f === active ? ' code-tab__file--on' : ''}`}>
              <button
                aria-current={f === active}
                title={f.dir === files.dir ? f.path : `${f.path}\n${t('code.otherFolder', { dir: f.dir })}`}
                onClick={() => {
                  if (narrow) setTree(false);
                  files.activate(f);
                }}
              >
                {nameOf(f.path)}
                {f.dirty && <span className="code-tab__dot" role="img" aria-label={t('code.unsaved')} />}
              </button>
              <button className="code-tab__close" title={t('code.closeFile', { name: nameOf(f.path) })} aria-label={t('code.closeFile', { name: nameOf(f.path) })} onClick={() => files.close(f)}>
                <CloseIcon size={12} />
              </button>
            </div>
          ))}
        </div>
        {active?.buffer && (
          <>
            <button className="code-tab__btn" title={t('code.search')} aria-label={t('code.search')} onClick={() => active.buffer?.search()}>
              <SearchTextIcon size={15} />
            </button>
            <button className="code-tab__save" title={t('code.saveHint')} disabled={!active.dirty || active.saving} onClick={() => void files.save(active)}>
              <SaveIcon size={14} /> {t('code.save')}
            </button>
          </>
        )}
        {onWide && (
          <button className="code-tab__btn" title={t(wide ? 'code.shrink' : 'code.widen')} aria-label={t(wide ? 'code.shrink' : 'code.widen')} aria-pressed={wide} onClick={() => onWide(!wide)}>
            {wide ? <ShrinkIcon size={15} /> : <WidenIcon size={15} />}
          </button>
        )}
      </div>
      <div className="code-tab__body">
        <nav className="code-tab__tree" aria-label={t('code.files')}>
          {changes && (
            <div className="code-tab__views" role="group" aria-label={t('code.views')}>
              <button aria-pressed={inChanges} onClick={() => files.setView('changes')}>
                {changes.length > 0 ? t('code.changesCount', { n: changes.length }) : t('code.changes')}
              </button>
              <button aria-pressed={!inChanges} onClick={() => files.setView('files')}>{t('code.files')}</button>
            </div>
          )}
          {inChanges ? <ChangeList files={files} active={active} onOpen={open} /> : <>
          <input
            ref={filter}
            type="search"
            placeholder={t('code.filter')}
            aria-label={t('code.filter')}
            value={query}
            onFocus={() => void (files.names ?? files.loadNames())}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
              if (e.key !== 'Enter' || !matches?.length) return;
              setQuery('');
              open(matches[0]);
            }}
          />
          <div className="code-tab__entries">
            {files.treeError && <p className="code-tab__note code-tab__note--bad" role="alert">{files.treeError}</p>}
            {matches
              ? matches.map((path) => (
                  <button key={path} className="code-tab__entry code-tab__entry--found" title={path} onClick={() => open(path)}>
                    <span>{nameOf(path)}</span>
                    <small>{path.slice(0, -nameOf(path).length - 1)}</small>
                  </button>
                ))
              : branch('', 0)}
            {matches?.length === 0 && files.names && <p className="code-tab__note">{t('code.noMatch')}</p>}
          </div>
          </>}
        </nav>
        <div className="code-tab__main">
          {active ? <FileView key={CodeFiles.key(active)} file={active} files={files} wrap={wrap} onQuote={onQuote} /> : <p className="code-tab__note">{t(inChanges ? 'code.pickChange' : 'code.pick')}</p>}
        </div>
      </div>
    </div>
  );
}

function Counts({ change: { added, removed } }: { change: FileChange }) {
  if (added === undefined) return null;
  return (
    <span className="code-tab__counts">
      <ins>+{added}</ins>
      <del>−{removed}</del>
    </span>
  );
}

function ChangeList({ files, active, onOpen }: { files: CodeFiles; active?: OpenFile; onOpen: (path: string) => void }) {
  const { t } = useTranslation();
  const { files: changes, branch, more } = files.changes!;
  return (
    <>
      <div className="code-tab__since">
        {branch ? (
          <select aria-label={t('code.since')} value={files.whole ? 'branch' : 'commit'} onChange={(e) => files.setView('changes', e.target.value === 'branch')}>
            <option value="commit">{t('code.sinceCommit')}</option>
            <option value="branch">{t('code.sinceBranch')}</option>
          </select>
        ) : (
          t('code.sinceCommit')
        )}
      </div>
      <div className="code-tab__entries">
        {changes!.map((change) => {
          const name = nameOf(change.path);
          return (
            <button
              key={change.path}
              className={`code-tab__entry code-tab__entry--change${files.changeOf(active) === change ? ' code-tab__entry--on' : ''}`}
              title={change.path}
              onClick={() => onOpen(change.path)}
            >
              <span className={`code-tab__change-name${change.state === 'deleted' ? ' code-tab__change-name--deleted' : ''}`}>
                <span>{name}</span>
                {name !== change.path && <small>{change.path.slice(0, -name.length - 1)}</small>}
              </span>
              <Counts change={change} />
            </button>
          );
        })}
        {changes!.length === 0 && <p className="code-tab__note">{t('code.noChanges')}</p>}
        {more && <p className="code-tab__note">{t('code.moreChanges', { n: changes!.length })}</p>}
      </div>
    </>
  );
}

function FileView({ file, files, wrap, onQuote }: { file: OpenFile; files: CodeFiles; wrap: boolean; onQuote: (text: string) => void }) {
  const { t } = useTranslation();
  const at = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(false);
  const { buffer } = file;

  useEffect(() => {
    if (!buffer || !at.current) return;
    return buffer.show(at.current, { onSave: () => void files.save(file), onSelect: setSelected });
  }, [buffer, file, files]);

  const change = files.view === 'changes' ? files.changeOf(file) : undefined;
  const { before } = file;
  const plain = (text: string) => text.replace(/\r\n?/g, '\n');
  const sameText = change?.state === 'changed' && buffer && !file.dirty && before && !before.not && plain(before.content ?? '') === plain(buffer.text());

  const quote = () => {
    const part = buffer?.selected();
    if (!part) return;
    const lines = part.from === part.to ? part.from : `${part.from}-${part.to}`;
    onQuote(`\`${file.path}:${lines}\`\n${quoted(part.text)}`);
  };

  return (
    <>
      {change && (
        <div className="code-tab__change">
          <span title={file.path}>{file.path}</span>
          <Counts change={change} />
          <button disabled={file.saving || file.kind === 'loading'} onClick={() => files.discard(change)}>
            {t(change.state === 'deleted' ? 'code.restoreFile' : 'code.discardFile')}
          </button>
        </div>
      )}
      {change && (file.kind === 'deleted' || sameText) && <p className="code-tab__note">{t(sameText ? 'code.sameText' : 'code.deleted')}</p>}
      {file.error && (
        <p className="code-tab__note code-tab__note--bad" role="alert">
          <WarningIcon size={14} /> <span>{file.error}</span>
        </p>
      )}
      {file.clash && (
        <div className="code-tab__clash" role="alert">
          <span>{t(file.clash === 'gone' ? 'code.gone' : 'code.changed')}</span>
          {file.clash === 'changed' && <button onClick={() => void files.takeTheirs(file, wrap)}>{t('code.theirs')}</button>}
          {buffer && <button onClick={() => void files.save(file, true)}>{t(file.clash === 'gone' ? 'code.saveAgain' : 'code.mine')}</button>}
        </div>
      )}
      {file.kind === 'loading' && (
        <p className="code-tab__note">
          <SpinnerIcon className="tool__spinner" size={14} /> {t('code.loading')}
        </p>
      )}
      {(file.kind === 'notText' || file.kind === 'notSmall') && <p className="code-tab__note">{t(`code.${file.kind}`)}</p>}
      {file.kind === 'image' && (
        <div className="code-tab__image">
          <img src={files.url('image', { path: file.path, v: file.version }, file.dir)} alt={file.path} />
        </div>
      )}
      {buffer && <div className="code-tab__editor" ref={at} />}
      {buffer && selected && (
        <button className="terminal-tab__quote code-tab__quote" onPointerDown={(e) => e.preventDefault()} onClick={quote}>
          <QuoteIcon size={14} /> {t('terminal.quote')}
        </button>
      )}
    </>
  );
}

/** Before something unsaved is closed, or a file put back. Over the whole page, so outside the tab. */
export function CodeAsks({ files }: { files: CodeFiles }) {
  const { t } = useTranslation();
  useCodeFiles(files);
  const wrap = usePhone();
  const { asking, discarding } = files;
  if (!asking && !discarding) return null;
  const [title, message, yes, go] = asking
    ? [t('code.closeTitle'), t('code.closeUnsaved', { names: asking.lost.map((f) => f.path).join(', ') }), t('code.closeAnyway'), () => files.close(asking.file, true)]
    : [
        t('code.discardTitle'),
        t(discarding!.state === 'new' ? 'code.discardNew' : 'code.discardChanged', { name: discarding!.path }),
        t('code.discardFile'),
        () => void files.putBack(discarding!, wrap),
      ];
  return (
    <div className="app__confirm-overlay" onClick={() => files.stay()}>
      <div className="app__confirm-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="app__confirm-title">{title}</div>
        <p className="app__confirm-message">{message}</p>
        <div className="app__confirm-buttons">
          <button className="app__confirm-btn" onClick={() => files.stay()}>{t('common.cancel')}</button>
          <button className="app__confirm-btn app__confirm-btn--danger" onClick={go}>{yes}</button>
        </div>
      </div>
    </div>
  );
}
