import { announceReady, caretaker, loadEntry } from './channel.js';

const { mount } = await loadEntry();
if (typeof mount !== 'function') throw new Error('The plugin page must export a function named "mount".');
mount(document.getElementById('root')!, caretaker);
announceReady();
