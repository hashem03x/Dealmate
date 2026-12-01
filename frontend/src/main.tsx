import { config } from '@fortawesome/fontawesome-svg-core';
import '@fortawesome/fontawesome-svg-core/styles.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { router } from './app/router';
import { AuthProvider } from './features/auth/AuthContext';
import './i18n';
import { LocaleProvider } from './i18n/LocaleProvider';
import { captureInstallPrompt, registerServiceWorker } from './pwa/pwa';
import { ApiError } from './services/api';

config.autoAddCss = false;
// index.html carries the home page's title for crawlers and link previews; in the browser, pages
// read "DealMate" unless they set their own (the public website does, per page and language).
document.title = 'DealMate';
captureInstallPrompt();
registerServiceWorker();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      // Offline: keep showing what's loaded instead of erroring; refetch when back online.
      networkMode: 'online',
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocaleProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </LocaleProvider>
  </StrictMode>,
);
