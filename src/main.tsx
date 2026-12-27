import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { LIVE, SUPABASE } from './data/mode';
import { applyLook } from './lib/look';
import { useRoute, useRouteParam } from './lib/router';
import { LiveGate } from './live/LiveGate';
import { PublicShop } from './live/PublicShop';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

/** A customer's link opens with no login and beside an open shop, also in a browser that shows the demo. */
function Root() {
  const catalog = useRoute() === 'catalog';
  const shop = useRouteParam('shop');
  if (catalog && SUPABASE && (LIVE || shop)) return <PublicShop />;
  return LIVE ? <LiveGate><App /></LiveGate> : <App />;
}

applyLook();
createRoot(root).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);

// Opens with no internet once it has been opened online. Not in development, where it would hide changes.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
