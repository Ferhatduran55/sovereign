/** Application entry: mounts the React host component which boots Project Sovereign. */
import { StrictMode, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { installSkin } from './ui/design/install';
import App from './App';

// The design system ships before React mounts: tokens (from TS, so the plates and the game cannot
// disagree), inlined typefaces, and the panel skin. Guarded by an id, so StrictMode's remount is free.
installSkin();

// StrictMode double-mounts in dev on purpose: `App` guards its effect with a ref so the extra
// mount/unmount pair is a real teardown test rather than a duplicated renderer.
const root = document.getElementById('root');
if (root) createRoot(root).render(createElement(StrictMode, null, createElement(App)));
