import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

/* 运行时错误直接写进标签页标题（没有控制台时也能看到） */
window.addEventListener('error', e => { document.title = 'ERR ' + e.message; });
window.addEventListener('unhandledrejection', e => { document.title = 'REJ ' + (e.reason && (e.reason.message || e.reason)); });

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
