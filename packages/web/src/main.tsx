import { StrictMode } from 'react';
import { fontFace } from './export/font';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initLanguage } from './i18n';
import { idbAutosaveStorage } from './files/autosave';
import { FileController } from './files/FileController';
import { createFileService } from './files/service';
import { renderScheme } from './store/derive';
import { EditorStore } from './store/EditorStore';
import './app.css';

const style = document.createElement('style');
style.textContent = fontFace;
document.head.appendChild(style);

const store = new EditorStore();
const controller = new FileController({
  store,
  files: createFileService(),
  autosave: idbAutosaveStorage(),
});
void controller.start();

if (import.meta.env.DEV) {
  // Отладочный доступ из консоли браузера; в производственной сборке блок удаляется.
  Object.assign(window, {
    __gost: {
      store,
      controller,
      layout: () => {
        const { doc, activeSchemeId } = store.getState();
        return renderScheme(doc, activeSchemeId).layout;
      },
    },
  });
}

initLanguage();

const root = document.getElementById('root');
if (root === null) throw new Error('не найден элемент #root');

createRoot(root).render(
  <StrictMode>
    <App store={store} controller={controller} />
  </StrictMode>,
);
