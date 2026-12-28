import { createElement, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { announceReady, loadEntry } from './channel.js';

const Page = (await loadEntry()).default;
if (typeof Page !== 'function') throw new Error('The plugin page must export a React component as default.');
createRoot(document.getElementById('root')!).render(createElement(Page as ComponentType));
announceReady();
