import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

interface ToastItem {
  id: number;
  text: string;
  tone: 'success' | 'error';
}

const ToastContext = createContext<(text: string, tone?: 'success' | 'error') => void>(() => undefined);

/**
 * Polite, auto-dismissing confirmation messages ("Patient checked in").
 * They sit at the bottom centre, away from page actions (top right) and step buttons (bottom right),
 * let clicks pass between them, and can be closed. Errors stay longer than confirmations.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const dismiss = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (text: string, tone: 'success' | 'error' = 'success') => {
      const id = Date.now() + Math.random();
      // Newest message only, plus at most one earlier error (an error must not be pushed away by a confirmation).
      setItems((list) => [...list.filter((t) => t.tone === 'error').slice(-1), { id, text, tone }]);
      window.setTimeout(() => dismiss(id), tone === 'error' ? 8000 : 3500);
    },
    [dismiss],
  );
  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast--${t.tone}`}>
            <Icon name={t.tone === 'success' ? 'check' : 'alert'} size={18} />
            <span className="toast__text">{t.text}</span>
            <button type="button" className="toast__close" aria-label="Dismiss message" onClick={() => dismiss(t.id)}>
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
