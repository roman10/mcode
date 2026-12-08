import { useRef, useState } from 'react';
import { submissionError } from '../utils/prompt-task';

export function useDialogSubmission(onOpenChange: (open: boolean) => void) {
  const pending = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (submit: () => Promise<unknown>, fallback: string): Promise<void> => {
    if (pending.current) return;
    pending.current = true;
    setIsSubmitting(true);
    setError(null);
    try {
      await submit();
    } catch (cause) {
      setError(submissionError(cause, fallback));
      return;
    } finally {
      pending.current = false;
      setIsSubmitting(false);
    }
    onOpenChange(false);
  };

  const changeOpen = (open: boolean): void => {
    if (pending.current) return;
    setError(null);
    onOpenChange(open);
  };

  return { run, changeOpen, isSubmitting, error };
}
