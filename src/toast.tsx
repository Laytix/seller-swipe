import { Snackbar } from '@telegram-apps/telegram-ui';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type ShowToast = (message: string, ms?: number) => void;
const ToastContext = createContext<ShowToast>(() => {});

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; ms: number; key: number } | null>(null);
  const show = useCallback<ShowToast>((message, ms = 2600) => setToast({ message, ms, key: Date.now() }), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        <Snackbar key={toast.key} duration={toast.ms} onClose={() => setToast(null)} className="toast">
          {toast.message}
        </Snackbar>
      )}
    </ToastContext.Provider>
  );
}
