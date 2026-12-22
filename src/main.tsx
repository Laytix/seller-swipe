import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@telegram-apps/telegram-ui/dist/styles.css';
import './app.css';
import { App } from './App';
import { OtherTab } from './components/OtherTab';
import { initStore } from './lib/store';
import { isActiveTab } from './lib/tabLock';
import { initTelegram } from './lib/telegram';

initTelegram();

// Saved data loads from IndexedDB (async) before the first render.
const root = createRoot(document.getElementById('root')!);
const render = () => root.render(<StrictMode>{isActiveTab() ? <App /> : <OtherTab />}</StrictMode>);
initStore(render).finally(render);
