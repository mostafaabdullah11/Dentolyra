import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { chunks, routes } from './App';
import { AuthProvider } from './auth/AuthContext';
import { ToastProvider } from './components/ui/Toast';

/** The first page of a workspace is fetched while the session is still being checked. */
const AHEAD: Record<string, (keyof typeof chunks)[]> = { doctor: ['doctor', 'staff'], reception: ['staff'], manager: ['staff'], print: ['print'], patient: ['portal'] };

export function start() {
  // After an update of the server the old files are gone: load the page once more instead of failing.
  window.addEventListener('vite:preloadError', (e) => {
    const last = Number(sessionStorage.getItem('clinic.reloaded') ?? 0);
    if (Date.now() - last < 60_000) return;
    e.preventDefault();
    sessionStorage.setItem('clinic.reloaded', String(Date.now()));
    window.location.reload();
  });
  for (const name of AHEAD[window.location.pathname.split('/')[1] ?? ''] ?? []) void chunks[name].preload();
  const router = createBrowserRouter(routes);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </StrictMode>,
  );
}
