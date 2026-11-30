import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import LiveDiagnostic from './LiveDiagnostic.jsx';
import './styles.css';

const isLiveLab = new URLSearchParams(window.location.search).get('live-test') === '1';
createRoot(document.getElementById('root')).render(
  <React.StrictMode>{isLiveLab ? <LiveDiagnostic /> : <App />}</React.StrictMode>
);
