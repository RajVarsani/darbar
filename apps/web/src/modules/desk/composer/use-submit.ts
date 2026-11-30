import { useState } from 'react';
import { errorText } from '../../../lib/api/client';

// one busy flag and one message line per form
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  async function run(work: () => Promise<string | void>) {
    setBusy(true);
    setNote(null);
    try {
      const msg = await work();
      if (msg) setNote({ text: msg });
    } catch (e) {
      setNote({ text: errorText(e), bad: true });
    } finally {
      setBusy(false);
    }
  }
  return { busy, note, setNote, run };
}

export const submitOnMetaEnter = (e: React.KeyboardEvent<HTMLElement>) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    (e.currentTarget.closest('form') as HTMLFormElement | null)?.requestSubmit();
  }
};
