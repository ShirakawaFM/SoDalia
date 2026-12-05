/*
 * host/main.tsx
 *
 * Entry point of the standalone visualizer page, which runs inside an iframe embedded in
 * Soda Music's page.
 *
 * The parent owns Soda's service bus and the audio graph; this page only receives the
 * state over postMessage and draws Folia's visualizer.
 *
 * Production has no DevTools here, so every failure is also drawn onto the page by the
 * React-independent panel in ./bootGuard (installed first by an inline script in index.html).
 */

import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';

import { installBootGuard, reportEmptyRoot, reportRuntimeError } from './bootGuard';
import { SodaFoliaErrorBoundary } from './ErrorBoundary';

import '../folia/src/index.css';
import './styles.css';

// Folia's own i18n bundle — the same side-effect import folia/src/bootstrap.tsx performs.
// Without it react-i18next stays uninitialized, every t(...) renders an empty string, and
// the visualizer's "waiting for music" hint plus the mode names come out blank.
import i18n from '../folia/src/i18n/config';

// The iframe's navigator locale inside Soda is not the user's language (Electron's own
// locale leaks through there); the host page belongs to a Chinese app, so pin Simplified
// Chinese, the way the rest of Soda's UI is.
if (i18n.resolvedLanguage !== 'zh-CN') {
  void i18n.changeLanguage('zh-CN');
}

import VisualizerHost from './VisualizerHost';
import { useImmersive } from './immersiveStore';
import ModePicker from './ModePicker';
import SettingsPanel from './SettingsPanel';
import { useVisualizerSettingsStore } from '../folia/src/stores/useVisualizerSettingsStore';

// Chromium mints a fresh glyph strike for every new shadow-blur radius and device text size it is
// asked for, and the canvas lyric styles ask for both every frame (glow sweeps, a moving camera).
// Folia ships a mitigation — glows become drop-shadow filters, blur radii snap to whole pixels,
// zoomed text is rasterised at a bounded set of scales — but only switches it on by default on
// Linux, where the underlying cache leak ends in a frozen compositor. On Windows the leak is small,
// so it stays off; what it costs here is visible: text that trembles, flickers and steps while the
// rest of the scene (vector/GPU) runs smoothly. For this host the trade is clearly worth it.
useVisualizerSettingsStore.getState().handleToggleGlowBlurQuantize(true);

const postToParent = (message: unknown) => {
  try {
    (window.parent as Window).postMessage(message, '*');
  } catch {
    /* the parent may be gone */
  }
};

const App: React.FC = () => {
  useEffect(() => {
    // The parent waits for this before it starts pumping state.
    postToParent({ type: 'ready' });
    document.documentElement.dataset.sodaFoliaReady = '1';

    // Once the iframe has the keyboard focus, Soda's own Escape listener (in the parent page)
    // never sees the key, so the overlay could not be closed. Forward it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        postToParent({ type: 'diag', line: '请求退出: iframe 收到 Esc' });
        postToParent({ type: 'exit', from: 'esc-key' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    // A right click lands on this document, not on the parent overlay, so the parent's own
    // contextmenu handler never fires. The chrome's exit button promises "Esc / 右键", so the
    // frame forwards it itself.
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      postToParent({ type: 'diag', line: '请求退出: iframe 右键' });
      postToParent({ type: 'exit', from: 'contextmenu' });
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, []);

  const immersive = useImmersive();

  return (
    <div className={`soda-folia-root${immersive ? ' is-immersive' : ''}`}>
      <SodaFoliaErrorBoundary>
        <VisualizerHost />
      </SodaFoliaErrorBoundary>
      <div className="soda-folia-chrome">
        <button
          type="button"
          className="soda-folia-back"
          onClick={() => {
            postToParent({ type: 'diag', line: '请求退出: 宿主返回按钮' });
            postToParent({ type: 'exit', from: 'back-button' });
          }}
          title="返回汽水音乐"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          <span>返回</span>
        </button>
        <ModePicker compact />
        <SettingsPanel />
      </div>
    </div>
  );
};

// The earliest statement of the entry module: make sure the panel exists even when the inline
// script in index.html did not run, and record that the module bundle started executing.
const boot = installBootGuard();

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container, {
    // React 19 reports uncaught and recoverable errors through these callbacks instead of
    // rethrowing them; route them into the panel as well.
    onUncaughtError: (error: unknown) => reportRuntimeError('React 未捕获错误', error),
    onRecoverableError: (error: unknown) => reportRuntimeError('React 可恢复错误', error),
  });
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );

  // React 19 unmounts the whole tree when a render error is not caught, which leaves #root empty.
  window.setTimeout(() => {
    if (container.childElementCount === 0) {
      reportEmptyRoot(container);
    } else {
      boot.settle();
    }
  }, 300);
} else {
  boot.report({
    kind: '页面结构错误',
    title: '页面里没有 #root',
    message: "document.getElementById('root') 返回 null，React 无处挂载。",
  });
}
