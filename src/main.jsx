import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import LiveDiagnostic from './LiveDiagnostic.jsx';
import './styles.css';

const path = window.location.pathname;
const isLiveLab = path === '/live-test' || path === '/live-test/';
createRoot(document.getElementById('root')).render(
  <React.StrictMode>{isLiveLab ? <LiveDiagnostic /> : <App />}</React.StrictMode>
);
