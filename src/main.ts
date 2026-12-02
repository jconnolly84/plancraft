import './style.css';
import { Editor } from './editor';
import { UI } from './ui';
import { ensureFonts, loadCatalog, TITLE_FONT, TEXT_FONT, HAND_FONT } from './fonts';

const ed = new Editor();
const ui = new UI(ed);
(window as any).plancraft = { ed, ui }; // for tests and debugging

async function boot() {
  loadCatalog();
  ed.mount(document.getElementById('canvas-host')!, document.getElementById('c') as HTMLCanvasElement);
  ui.start();
  await ensureFonts([TITLE_FONT, TEXT_FONT, HAND_FONT]);
  await ed.newDoc('My plan', 'a4l');
  ui.after();
  ui.welcome(false);
}
boot();
