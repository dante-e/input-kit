import './styles/tokens.css';
import './styles/app.css';
import { WorkspaceStore } from './state/store.ts';
import { InputKitApp } from './ui/app.ts';

const root = document.getElementById('app');
if (!root) {
  throw new Error('Could not find #app root element.');
}

const store = new WorkspaceStore();
if (location.hash === '#example') {
  store.loadExample();
  store.setMobileTab('output');
}
new InputKitApp(root, store);
