import { createContext, useContext } from 'react';

/** Every window sends notices to the toaster owned by its signed-in workspace. */
export const ToastScope = createContext<string | undefined>(undefined);
export const useToastScope = () => useContext(ToastScope);
