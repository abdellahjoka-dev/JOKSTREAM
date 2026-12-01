import React from 'react';
import { createRoot } from 'react-dom/client';
import LiveDiagnostic from './LiveDiagnostic.jsx';
import './styles.css';

document.title = 'JOKSTREAM · Isolated Live Player Lab';
createRoot(document.getElementById('root')).render(
  <React.StrictMode><LiveDiagnostic /></React.StrictMode>
);
