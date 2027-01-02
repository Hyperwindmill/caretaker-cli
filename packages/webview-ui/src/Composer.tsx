import { useState, useRef, useEffect, type Dispatch, type SetStateAction, type KeyboardEvent, type ClipboardEvent, type DragEvent } from 'react';
import type { PendingWake, SlashEntry } from 'caretaker-types';
import type { ContextUsage, EditorAt, SupervisorStatus } from './bridge.js';
import type { QueuedMessage } from './chat_state.js';
import { DocIcon, CloseIcon, AttachIcon, CodeIcon, MicIcon, WarningIcon } from './icons.js';
import { ContextMeter, type ContextActions } from './ContextMeter.js';
import { SupervisorLight } from './SupervisorLight.js';
import { ReasoningSelect, type ReasoningChoice } from './ReasoningSelect.js';
import { shouldFocusComposer } from './composer_utils.js';
import { filterSlashEntries, slashQuery } from './slash_menu.js';
import { wakeTime } from './wake_state.js';
import { dateLocale } from './i18n/index.js';
import { useTranslation } from 'react-i18next';

export type ComposerAttachment = { name: string; mime: string; base64: string };

export interface ComposerProps {
  disabled: boolean;
  canAbort: boolean;
  /** False: not taken, the text stays in the box. */
  onSend: (text: string, attachments?: Array<{ name: string; mime: string; base64: string }>) => unknown;
  onAbort: () => void;
  /** Undefined where it is shown elsewhere. */
  contextUsage?: ContextUsage | null;
  contextActions?: ContextActions;
  /** Voice control, or null when voice is unavailable on this surface. */
  voice?: {
    phase: 'idle' | 'recording' | 'transcribing' | 'awaiting' | 'speaking';
    mode: 'dictate' | 'conversation';
    canSpeak: boolean;
    hearing: string;
    engine: 'device' | 'caretaker' | null;
    setMode: (mode: 'dictate' | 'conversation') => void;
    toggle: () => void;
  } | null;
  /** Who answers the agent's confirmations, or null where only the user can. */
  supervisor?: { on: boolean; set: (on: boolean) => void; status: SupervisorStatus | null; judging: boolean } | null;
  /** How much the model reasons, or null where it has no levels. */
  reasoning?: ReasoningChoice | null;
  value?: string;
  onValueChange?: (val: string) => void;
  /** false hides the attach control and ignores files (drop, paste, picker);
   *  sends never carry attachments. Default true. */
  allowAttachments?: boolean;
  /** Bump to focus the input explicitly (desktop assistant activation without
   *  voice). 0/undefined never focuses; only a change does. */
  focusToken?: number;
  /** Commands and skills offered when the text starts with `/`. */
  slashEntries?: SlashEntry[];
  /** Files next to the text, when the caller holds them (as with `value`). */
  attachments?: ComposerAttachment[];
  onAttachmentsChange?: Dispatch<SetStateAction<ComposerAttachment[]>>;
  /** Messages waiting for the agent, each with a way to take it back. */
  queued?: QueuedMessage[];
  onUnqueue?: (id: string) => void;
  /** When the agent goes on by itself, and whether it waits for the user to do so. */
  wakes?: { wakes: PendingWake[]; held: boolean } | null;
  onCancelWake?: (id: string) => void;
  /** The file open beside the chat, and whether the agent is told of it. */
  openFile?: { at: EditorAt; told: boolean; set: (told: boolean) => void } | null;
}

export function Composer({
  disabled,
  canAbort,
  onSend,
  onAbort,
  contextUsage,
  contextActions,
  voice = null,
  supervisor = null,
  reasoning = null,
  value: propValue,
  onValueChange: propOnValueChange,
  allowAttachments = true,
  focusToken,
  slashEntries = [],
  attachments: propAttachments,
  onAttachmentsChange,
  queued = [],
  onUnqueue,
  wakes = null,
  onCancelWake,
  openFile = null,
}: ComposerProps) {
  const { t } = useTranslation();
  const [internalValue, setInternalValue] = useState('');
  const value = propValue !== undefined ? propValue : internalValue;
  const setValue = (val: string | ((prev: string) => string)) => {
    if (propOnValueChange) {
      if (typeof val === 'function') {
        propOnValueChange(val(value));
      } else {
        propOnValueChange(val);
      }
    } else {
      setInternalValue(val);
    }
  };

  const [ownAttachments, setOwnAttachments] = useState<ComposerAttachment[]>([]);
  const attachments = propAttachments ?? ownAttachments;
  const setAttachments = onAttachmentsChange ?? setOwnAttachments;
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounter = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Seed `true` so a composer that mounts already enabled counts as a
  // disabled -> enabled transition and autofocuses on load (guarded below).
  const prevDisabled = useRef(true);

  // Restore focus to the input when it becomes usable again — turn finished,
  // confirmation resolved, or an agent selected — but only when the webview
  // already holds focus, so we never steal the caret from the editor (VSCode
  // sidebar) or another window. See shouldFocusComposer / the design spec.
  useEffect(() => {
    if (shouldFocusComposer(prevDisabled.current, disabled, document.hasFocus())) {
      inputRef.current?.focus();
    }
    prevDisabled.current = disabled;
  }, [disabled]);

  useEffect(() => {
    if (focusToken) inputRef.current?.focus();
  }, [focusToken]);

  // The `/` menu. The highlighted row and Esc both belong to one exact text:
  // typing on resets the first and brings back the second.
  const query = disabled ? null : slashQuery(value);
  const slashMatches = query === null ? [] : filterSlashEntries(slashEntries, query);
  const [slashRow, setSlashRow] = useState({ value: '', index: 0 });
  const [slashClosed, setSlashClosed] = useState<string | null>(null);
  const slashOpen = slashMatches.length > 0 && slashClosed !== value;
  const slashIndex = slashRow.value === value ? Math.min(slashRow.index, slashMatches.length - 1) : 0;
  const slashListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (slashOpen) slashListRef.current?.children[slashIndex]?.scrollIntoView({ block: 'nearest' });
  }, [slashOpen, slashIndex, value]);

  const pickSlash = (entry: SlashEntry): void => {
    setValue(`/${entry.name} `);
    inputRef.current?.focus();
  };

  const hasContent = value.trim().length > 0 || attachments.length > 0;

  const send = (): void => {
    if (onSend(value, attachments.length > 0 ? attachments : undefined) === false) return;
    setValue('');
    setAttachments([]);
    inputRef.current?.focus();
  };

  const removeAttachment = (idx: number): void => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleFiles = (files: FileList | null): void => {
    if (!allowAttachments || !files) return;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file) continue;

      const reader = new FileReader();
      reader.onload = (e) => {
        const result = e.target?.result;
        if (typeof result === 'string') {
          const commaIdx = result.indexOf(',');
          const base64 = result.slice(commaIdx + 1);
          setAttachments((prev) => [
            ...prev,
            {
              name: file.name,
              mime: file.type || 'application/octet-stream',
              base64,
            },
          ]);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    if (allowAttachments && e.clipboardData.files && e.clipboardData.files.length > 0) {
      handleFiles(e.clipboardData.files);
    }
  };

  const onDragEnter = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    if (!allowAttachments) return;
    dragCounter.current++;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const onDragLeave = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    dragCounter.current--;
    if (dragCounter.current <= 0) {
      setIsDragging(false);
      dragCounter.current = 0;
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setIsDragging(false);
    dragCounter.current = 0;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (slashOpen && !e.nativeEvent.isComposing) {
      const picked = slashMatches[slashIndex];
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) {
        e.preventDefault();
        setSlashRow({ value, index: (slashIndex + step + slashMatches.length) % slashMatches.length });
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashClosed(value);
        return;
      }
      // Enter on a name already typed in full sends it.
      if ((e.key === 'Tab' || (e.key === 'Enter' && picked.name !== query)) && !e.shiftKey) {
        e.preventDefault();
        pickSlash(picked);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  const voiceState = !voice
    ? ''
    : voice.phase === 'recording'
      ? t(voice.engine ? `composer.listeningWith.${voice.engine}` : 'composer.listening')
      : voice.phase === 'transcribing'
        ? t('composer.transcribing')
        : voice.phase === 'awaiting'
          ? t('composer.awaitingAnswer')
          : voice.phase === 'speaking'
            ? t(voice.engine ? `composer.speakingWith.${voice.engine}` : 'composer.speaking')
            : '';

  return (
    <div 
      className={`composer ${isDragging ? 'composer--dragging' : ''}`}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <div className="composer__dropzone-overlay">
        {t('composer.drop')}
      </div>
      {wakes && (wakes.held || wakes.wakes.length > 0) && (
        <ul className="composer__queue" aria-label={t('wake.pending')}>
          {wakes.held && (
            <li className="composer__queued composer__queued--held">
              <WarningIcon size={13} />
              {t('wake.held')}
            </li>
          )}
          {wakes.wakes.map((w) => (
            <li key={w.id} className="composer__queued">
              <span className="composer__queued-tag">{t('wake.at', { time: wakeTime(w) })}</span>
              <span className="composer__queued-text" title={w.note}>{w.note}</span>
              <button
                type="button"
                className="composer__attachment-remove"
                title={t('wake.cancel')}
                aria-label={t('wake.cancel')}
                onClick={() => onCancelWake?.(w.id)}
              >
                <CloseIcon size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {queued.length > 0 && (
        <ul className="composer__queue" aria-label={t('composer.queuedMessages')}>
          {queued.map((m) => (
            <li key={m.id} className="composer__queued">
              <span className="composer__queued-tag">{t('composer.queued')}</span>
              <span className="composer__queued-text" title={m.text}>
                {m.text || m.attachments?.map((a) => a.name).join(', ')}
              </span>
              {m.text && m.attachments && m.attachments.length > 0 && (
                <span className="composer__queued-files" title={m.attachments.map((a) => a.name).join(', ')}>
                  <AttachIcon size={12} /> {m.attachments.length}
                </span>
              )}
              <button
                type="button"
                className="composer__attachment-remove"
                title={t('composer.unqueue')}
                aria-label={t('composer.unqueue')}
                onClick={() => onUnqueue?.(m.id)}
              >
                <CloseIcon size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {(attachments.length > 0 || openFile) && (
        <div className="composer__attachments">
          {openFile && (
            <button
              type="button"
              className={`composer__attachment composer__open-file${openFile.told ? '' : ' composer__open-file--off'}`}
              aria-pressed={openFile.told}
              title={`${openFile.at.path}\n${t(openFile.told ? 'composer.openFileTold' : 'composer.openFileNotTold')}`}
              onClick={() => openFile.set(!openFile.told)}
            >
              <CodeIcon size={13} />
              <span className="composer__attachment-name">
                {openFile.at.path.slice(openFile.at.path.lastIndexOf('/') + 1)}
                {openFile.at.from && `:${openFile.at.from}${openFile.at.to ? `-${openFile.at.to}` : ''}`}
              </span>
            </button>
          )}
          {attachments.map((att, i) => (
            <div key={i} className="composer__attachment">
              {att.mime.startsWith('image/') ? (
                <img 
                  className="composer__attachment-thumb" 
                  src={`data:${att.mime};base64,${att.base64}`} 
                  alt={att.name} 
                />
              ) : (
                <span className="composer__attachment-icon"><DocIcon size={13} /></span>
              )}
              <span className="composer__attachment-name" title={att.name}>
                {att.name}
              </span>
              <button
                type="button"
                className="composer__attachment-remove"
                aria-label={t('composer.removeAttachment')}
                onClick={() => removeAttachment(i)}
              >
                <CloseIcon size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      {slashOpen && (
        <div className="composer__slash" id="composer-slash" role="listbox" aria-label={t('composer.slash')} ref={slashListRef}>
          {slashMatches.map((entry, i) => (
            <div
              key={entry.name}
              id={`composer-slash-${i}`}
              role="option"
              aria-selected={i === slashIndex}
              className={`composer__slash-item${i === slashIndex ? ' composer__slash-item--active' : ''}`}
              title={entry.description}
              // Keeps the focus in the message box.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pickSlash(entry)}
            >
              <span className="composer__slash-name">/{entry.name}</span>
              {entry.argumentHint && <span className="composer__slash-hint">{entry.argumentHint}</span>}
              <span className="composer__slash-desc">{entry.description}</span>
              <span className="composer__slash-kind">
                {t(`composer.slashKind.${entry.kind}`)} · {entry.source}
              </span>
            </div>
          ))}
        </div>
      )}
      {/* On a line of its own, so that the buttons below never move. */}
      {voice && (
        <div className={`composer__voice-line${voiceState ? ' composer__queued' : ''}`}>
          <span role="status" aria-live="polite" className="composer__queued-tag composer__voice-state">
            {voiceState}
          </span>
          {voice.phase === 'recording' && voice.hearing && (
            <span className="composer__voice-words">
              <span>{voice.hearing}</span>
            </span>
          )}
        </div>
      )}
      <textarea
        ref={inputRef}
        className="composer__input"
        value={value}
        placeholder={allowAttachments ? t('composer.placeholderFiles') : t('composer.placeholder')}
        rows={2}
        disabled={disabled}
        aria-controls={slashOpen ? 'composer-slash' : undefined}
        aria-activedescendant={slashOpen ? `composer-slash-${slashIndex}` : undefined}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={handlePaste}
      />
      <div className="composer__controls">
        {allowAttachments && (
          <>
            <button 
              type="button" 
              className="composer__action-btn"
              title={t('composer.attach')}
              aria-label={t('composer.attach')}
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
            >
              <AttachIcon size={16} />
            </button>
            <input 
              type="file" 
              ref={fileInputRef} 
              style={{ display: 'none' }} 
              onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }}
              multiple
            />
          </>
        )}
        {voice && (
          <div className="composer__voice">
            <button
              type="button"
              className={`composer__action-btn${
                voice.phase === 'recording'
                  ? ' composer__action-btn--recording'
                  : voice.phase === 'speaking'
                    ? ' composer__action-btn--speaking'
                    : ''
              }`}
              title={voice.phase === 'idle' ? t('composer.startVoice') : t('composer.stopVoice')}
              aria-label={voice.phase === 'idle' ? t('composer.startVoice') : t('composer.stopVoice')}
              aria-pressed={voice.phase !== 'idle'}
              onClick={voice.toggle}
              disabled={voice.phase === 'transcribing'}
            >
              <MicIcon size={16} />
            </button>
            {voice.canSpeak && (
              <select
                className="composer__voice-mode"
                value={voice.mode}
                onChange={(e) => voice.setMode(e.target.value as 'dictate' | 'conversation')}
                disabled={voice.phase !== 'idle'}
                aria-label={t('composer.voiceMode')}
              >
                <option value="dictate">{t('composer.dictate')}</option>
                <option value="conversation">{t('composer.conversation')}</option>
              </select>
            )}
          </div>
        )}
        {contextUsage === undefined && <span className="composer__spacer" />}
        {supervisor?.on && supervisor.status && (
          <SupervisorLight status={supervisor.status} judging={supervisor.judging} />
        )}
        {supervisor && (
          <select
            className="composer__voice-mode"
            value={supervisor.on ? 'supervisor' : 'user'}
            onChange={(e) => supervisor.set(e.target.value === 'supervisor')}
            aria-label={t('supervisor.selector')}
            title={t('supervisor.selectorHint')}
          >
            <option value="user">{t('supervisor.askMe')}</option>
            <option value="supervisor">{t('supervisor.name')}</option>
          </select>
        )}
        {reasoning && reasoning.levels.length > 0 && <ReasoningSelect {...reasoning} />}
        {contextUsage !== undefined && (
          <div className="composer__usage">
            {contextUsage && <ContextMeter usage={contextUsage} actions={contextActions} />}
          </div>
        )}
        {canAbort && (
          <button className="composer__send composer__send--danger" onClick={onAbort}>
            {t('composer.stop')}
          </button>
        )}
        {(!canAbort || hasContent) && (
          <button
            className="composer__send"
            disabled={disabled || !hasContent}
            title={canAbort ? t('composer.queueTitle') : undefined}
            onClick={send}
          >
            {canAbort ? t('composer.queue') : t('composer.send')}
          </button>
        )}
      </div>
    </div>
  );
}
