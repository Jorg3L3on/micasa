import { toast } from 'sonner';

/** True only when the text reached the clipboard. */
export const copyToClipboard = async (value: string, message: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(message);
    return true;
  } catch {
    toast.error('No se pudo copiar. Selecciona el texto y cópialo a mano.');
    return false;
  }
};
