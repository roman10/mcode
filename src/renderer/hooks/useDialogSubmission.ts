import { useRef, useState } from 'react';

function submissionError(cause: unknown, fallback: string): string {
  const message = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').trim() || fallback;
}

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
