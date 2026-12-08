/** Application entry: mounts the React host component which boots Project Sovereign. */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

const root = document.getElementById('root');
if (root) createRoot(root).render(createElement(App));
