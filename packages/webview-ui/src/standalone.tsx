import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { installFrameGate } from './plugin_frames.js';
import './styles.css';
import { keepPageSteady } from './steady_page.js';
import { isSetupPage } from './setup_step.js';
import i18n from './i18n/index.js';
import { Trans, useTranslation } from 'react-i18next';

// Before any other `message` listener: a plugin's iframe must not be able to
// speak to the app as if it were the server.
installFrameGate();
keepPageSteady();

const setup = isSetupPage(window.location.search);

function StandaloneApp() {
  const { t } = useTranslation();
  const [ws, setWs] = useState<WebSocket | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupClosed, setSetupClosed] = useState(false);

  useEffect(() => {
    let active = true;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/api/ws`);

    socket.onopen = () => {
      if (!active) return;
      setConnected(true);
      setError(null);
    };

    socket.onmessage = (event) => {
      if (!active) return;
      try {
        const data = JSON.parse(event.data);
        // Dispatch to window so App.tsx's event listener picks it up
        window.dispatchEvent(new MessageEvent('message', { data }));
      } catch (err) {
        console.error('Failed to parse WebSocket message:', err);
      }
    };

    socket.onerror = (err) => {
      if (!active) return;
      console.error('WebSocket error:', err);
      setError(i18n.t('connection.error'));
    };

    socket.onclose = () => {
      if (!active) return;
      setConnected(false);
      // The setup server lives as long as the setup: there is nothing to reconnect to.
      if (setup) {
        setSetupClosed(true);
        return;
      }
      // Reconnect after 3 seconds
      setTimeout(() => {
        if (active) {
          setAttempt((n) => n + 1);
        }
      }, 3000);
    };

    setWs(socket);

    return () => {
      active = false;
      socket.close();
    };
    // Not on `ws`, which is set here: the first connection would be closed at once
    // for a second one, and what the app sent meanwhile was lost.
  }, [attempt]);

  const postMessage = (msg: any) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    } else {
      console.warn('WebSocket is not open. Message dropped:', msg);
    }
  };

  if (setupClosed) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        fontFamily: 'system-ui, sans-serif',
        background: 'var(--vscode-editor-background, #1e1e1e)',
        color: 'var(--vscode-foreground, #f1f1f1)',
        padding: '20px',
        textAlign: 'center'
      }}>
        <h3>{t('setup.closed')}</h3>
        <p>{t('setup.closedText')}</p>
        <p>
          <Trans
            t={t}
            i18nKey="setup.later"
            values={{ command: 'npx @hyperwindmill/caretaker-cli web' }}
            components={{ code: <code /> }}
          />
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        fontFamily: 'system-ui, sans-serif',
        background: 'var(--vscode-editor-background, #1e1e1e)',
        color: 'var(--vscode-foreground, #f1f1f1)',
        padding: '20px',
        textAlign: 'center'
      }}>
        <h3 style={{ color: 'var(--vscode-errorForeground, #ff6b6b)' }}>{t('connection.failed')}</h3>
        <p>{error}</p>
        <button 
          onClick={() => setAttempt((n) => n + 1)}
          style={{
            background: '#007acc',
            color: 'white',
            border: 'none',
            padding: '8px 16px',
            borderRadius: '4px',
            cursor: 'pointer',
            marginTop: '10px'
          }}
        >
          {t('connection.retry')}
        </button>
      </div>
    );
  }

  if (!connected) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        fontFamily: 'system-ui, sans-serif',
        background: 'var(--vscode-editor-background, #1e1e1e)',
        color: 'var(--vscode-foreground, #f1f1f1)'
      }}>
        <div style={{
          border: '4px solid oklch(var(--ink) / 0.1)',
          width: '36px',
          height: '36px',
          borderRadius: '50%',
          borderLeftColor: '#007acc',
          animation: 'spin 1s linear infinite',
          marginBottom: '16px'
        }} />
        <span>{t('connection.connecting')}</span>
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  return <App postMessage={postMessage} layout="sidebar" setup={setup} />;
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root not found');
createRoot(rootEl).render(
  <StrictMode>
    <StandaloneApp />
  </StrictMode>
);
