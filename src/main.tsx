import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RepositoryStartup } from './storage/RepositoryStartup';
import { registerPwa } from './pwa/pwaRegistration';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <RepositoryStartup><App /></RepositoryStartup>
    </ErrorBoundary>
  </React.StrictMode>,
);

// 让首屏先获得网络和主线程，再开始下载完整的离线资源。
function prepareOffline() {
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(() => { void registerPwa(); }, { timeout: 2000 });
  } else {
    setTimeout(() => { void registerPwa(); }, 0);
  }
}
if (document.readyState === 'complete') prepareOffline();
else window.addEventListener('load', prepareOffline, { once: true });
