import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { LIVE } from './data/mode';
import { LiveGate } from './live/LiveGate';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    {LIVE ? <LiveGate><App /></LiveGate> : <App />}
  </StrictMode>,
);

// Opens with no internet once it has been opened online. Not in development, where it would hide changes.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
