import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { routes } from './App';
import { AuthProvider } from './auth/AuthContext';
import { ToastProvider } from './components/ui/Toast';
import { initClinicClock } from './data/clinicClock';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/pages.css';
import './styles/perio.css';
import './styles/section.css';
import './styles/scans.css';
import './styles/imaging.css';
import './styles/specialty.css';

const router = createBrowserRouter(routes);

// Sync to the clinic calendar first (falls back to the device clock if the API is unreachable).
await initClinicClock();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AuthProvider>
  </StrictMode>,
);
