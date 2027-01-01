import React, { useEffect, useState } from 'react';
import { CloseIcon, UpIcon, WarningIcon, FolderIcon } from './icons.js';
import { useTranslation } from 'react-i18next';

interface FolderPickerProps {
  id?: string;
  value: string;
  onChange: (path: string) => void;
  placeholder?: string;
}

export default function FolderPicker({ id, value, onChange, placeholder }: FolderPickerProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="input-with-action" style={{ display: 'flex', gap: '6px', width: '100%' }}>
      <input
        id={id}
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ flex: 1, minWidth: 0 }}
      />
      <button
        type="button"
        className="btn btn--secondary btn--xs"
        onClick={() => setIsOpen(true)}
        style={{ flexShrink: 0, padding: '6px 12px', fontSize: 'var(--text-sm)', height: '100%' }}
      >
        {t('folders.browse')}
      </button>

      {isOpen && (
        <FolderDialog initial={value} onSelect={onChange} onClose={() => setIsOpen(false)} />
      )}
    </div>
  );
}

/** The browser of the server's directories, on its own. */
export function FolderDialog({
  initial,
  onSelect,
  onClose,
}: {
  initial?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [directories, setDirectories] = useState<{ name: string; path: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDir = async (path?: string) => {
    setLoading(true);
    setError(null);
    try {
      const qs = path ? `?path=${encodeURIComponent(path)}` : '';
      const res = await fetch(`/api/fs/ls${qs}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setCurrentPath(data.currentPath);
      setDirectories(data.directories || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('folders.unable'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchDir(initial || undefined);
  }, []);

  const traverseUp = () => {
    if (!currentPath) return;

    // Simple robust parent calculation
    const parts = currentPath.split(/[/\\]/);
    if (parts.length > 1) {
      parts.pop();
      let parent = parts.join(currentPath.includes('\\') ? '\\' : '/');
      
      // Unix root fallback
      if (!parent && currentPath.startsWith('/')) {
        parent = '/';
      }
      
      // Windows root fallback (e.g. C:\)
      if (!parent && currentPath.includes(':\\')) {
        parent = currentPath.substring(0, 3);
      }

      if (parent) {
        fetchDir(parent);
      }
    }
  };

  const selectCurrent = () => {
    if (currentPath) {
      onSelect(currentPath);
    }
    onClose();
  };

  // Modern Premium Glassmorphic Styles
  const modalOverlayStyle: React.CSSProperties = {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(5, 5, 8, 0.7)',
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)',
    zIndex: 999999,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
  };

  const modalContentStyle: React.CSSProperties = {
    width: '100%',
    maxWidth: '460px',
    background: 'var(--vscode-editorWidget-background, rgba(20, 20, 26, 0.85))',
    border: '1px solid oklch(var(--ink) / 0.08)',
    borderRadius: '16px',
    boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6), 0 0 0 1px oklch(var(--ink) / 0.05)',
    display: 'flex',
    flexDirection: 'column',
    maxHeight: '50vh',
    overflow: 'hidden',
    color: 'var(--vscode-foreground, #e4e4e7)',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    animation: 'slideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards',
  };

  return (
    <div style={modalOverlayStyle} onClick={onClose}>
      <div style={modalContentStyle} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={{ padding: '16px', borderBottom: '1px solid oklch(var(--ink) / 0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600, fontSize: 'var(--text-lg)', letterSpacing: '0.02em' }}>{t('folders.title')}</span>
          <button
            onClick={onClose}
            aria-label={t('common.close')}
            style={{ background: 'transparent', border: 'none', color: 'var(--vscode-descriptionForeground, #a1a1aa)', cursor: 'pointer', fontSize: 'var(--text-2xl)', display: 'flex', alignItems: 'center' }}
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* Navigation Path Header */}
        <div style={{ padding: '10px 16px', background: 'oklch(0 0 0 / calc(0.2 * var(--sink)))', borderBottom: '1px solid oklch(var(--ink) / 0.06)', display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button
            type="button"
            onClick={traverseUp}
            className="btn btn--secondary btn--xs"
            style={{ padding: '4px 10px', fontSize: 'var(--text-xs)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            <UpIcon size={12} /> {t('folders.up')}
          </button>
          <div 
            style={{ 
              flex: 1, 
              fontSize: 'var(--text-sm)', 
              fontFamily: 'monospace', 
              whiteSpace: 'nowrap', 
              overflow: 'hidden', 
              textOverflow: 'ellipsis', 
              padding: '5px 8px', 
              background: 'oklch(var(--ink) / 0.04)', 
              border: '1px solid oklch(var(--ink) / 0.05)', 
              borderRadius: '4px',
              color: 'var(--vscode-textLink-foreground, #38bdf8)'
            }}
          >
            {currentPath || t('folders.loadingDir')}
          </div>
        </div>

        {/* List Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '12px', minHeight: 0 }}>
          {loading ? (
            <div style={{ padding: '24px', textAlign: 'center', fontSize: 'var(--text-md)', color: 'var(--vscode-descriptionForeground, #a1a1aa)' }}>
              {t('folders.loading')}
            </div>
          ) : error ? (
            <div style={{ padding: '24px', textAlign: 'center', fontSize: 'var(--text-md)', color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
              <WarningIcon size={14} /> {error}
            </div>
          ) : directories.length === 0 ? (
            <div style={{ padding: '24px', textAlign: 'center', fontSize: 'var(--text-md)', color: 'var(--vscode-descriptionForeground, #71717a)', fontStyle: 'italic' }}>
              {t('folders.empty')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
              {directories.map((dir) => (
                <button
                  key={dir.path}
                  type="button"
                  onClick={() => fetchDir(dir.path)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 12px',
                    fontSize: 'var(--text-md)',
                    background: 'transparent',
                    border: 'none',
                    borderRadius: '6px',
                    color: 'var(--vscode-foreground, #d4d4d8)',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    transition: 'background 0.2s',
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(56, 189, 248, 0.08)'}
                  onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                >
                  <span style={{ fontSize: 'var(--text-lg)', display: 'inline-flex' }}><FolderIcon size={14} /></span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {dir.name}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Actions Footer */}
        <div style={{ padding: '12px 16px', borderTop: '1px solid oklch(var(--ink) / 0.08)', display: 'flex', justifyContent: 'flex-end', gap: '8px', background: 'oklch(0 0 0 / calc(0.15 * var(--sink)))' }}>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={onClose}
            style={{ padding: '6px 14px', fontSize: 'var(--text-md)' }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={selectCurrent}
            disabled={!currentPath}
            style={{ padding: '6px 14px', fontSize: 'var(--text-md)' }}
          >
            {t('folders.select')}
          </button>
        </div>
      </div>
    </div>
  );
}
