import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { FigmaWorkspace } from './FigmaWorkspace';
import { PrivacyPage } from './PrivacyPage';
import './styles.css';

const path = window.location.pathname;
const isFigmaWorkspace = /^\/figma(\/|$)/.test(path);
const isPrivacy = /^\/privacy\/?$/.test(path);
const isHome = path === '/' || path === '/index.html';

// SEO: the home page and the privacy policy are indexed. The Figma workspace shows
// private files, and any other path is a "not found" that would otherwise copy the home page.
if (isPrivacy) {
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', 'https://pixelsmart.vercel.app/privacy');
  document.querySelector('meta[name="description"]')?.setAttribute(
    'content',
    'How PixelSmart handles your images and data: processed on your device by default, optional Cloud mode, no tracking.'
  );
} else if (!isHome) {
  const robots = document.createElement('meta');
  robots.name = 'robots';
  robots.content = 'noindex, follow';
  document.head.appendChild(robots);
  document.querySelector('link[rel="canonical"]')?.remove();
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isFigmaWorkspace ? <FigmaWorkspace /> : isPrivacy ? <PrivacyPage /> : <App />}</React.StrictMode>
);
