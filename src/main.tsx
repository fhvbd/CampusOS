import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { RepositoryStartup } from './storage/RepositoryStartup';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RepositoryStartup><App /></RepositoryStartup>
  </React.StrictMode>,
);
