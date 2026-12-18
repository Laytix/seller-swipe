import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@telegram-apps/telegram-ui/dist/styles.css';
import './app.css';
import { App } from './App';
import { initStore } from './lib/store';
import { initTelegram } from './lib/telegram';

initTelegram();

// Saved data loads from IndexedDB (async) before the first render.
initStore().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
