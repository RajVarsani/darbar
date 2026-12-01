import { Modal } from '@heroui/react';
import { File, X } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { slackFileUrl } from '../../../lib/api/slack-actions';
import type { SlackFile } from '../../../lib/api/types';
import { rise } from '../../../lib/motion/spec';
import { IconButton } from '../../../ui/button/button';
import { Pressable } from '../../../ui/pressable/pressable';
import styles from './slack.module.css';

const LIGHTBOX = rise(12);
export const isImageFile = (f: SlackFile) => /^image\//.test(f.mimetype) && !f.mimetype.startsWith('image/svg');
// the sync writes "[file: name]" as text for a file-only message; the files themselves stand in for it
export const fileOnlyText = (text: string) => /^(?:\[file: [^\]]*\]\s*)+$/.test(text.trim());

function size(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} KB`;
  return `${n} B`;
}

function Chip({ f }: { f: SlackFile }) {
  return (
    <span className={styles.fileChip}>
      <File className={styles.fileIcon} />
      <span className={styles.fileName}>{f.name}</span>
      {f.size ? <span className={styles.fileSize}>{size(f.size)}</span> : null}
    </span>
  );
}

// a message's files as Slack shows them: images inline (click to enlarge), anything else as a name chip
export function SlackFiles({ itemId, files }: { itemId: string; files: SlackFile[] }) {
  const [open, setOpen] = useState<SlackFile | null>(null);
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  return (
    <div className={styles.files}>
      {files.map(f => isImageFile(f) && !broken.has(f.id) ? (
        <Pressable key={f.id} className={styles.image} aria-label={`Open ${f.name}`} onPress={() => setOpen(f)}>
          <img src={slackFileUrl(itemId, f.id)} alt={f.name} loading="lazy" onError={() => setBroken(b => new Set(b).add(f.id))} />
        </Pressable>
      ) : <Chip key={f.id} f={f} />)}
      <Modal.Backdrop isOpen={!!open} onOpenChange={o => { if (!o) setOpen(null); }} isDismissable>
        <Modal.Container placement="center" className={styles.lightboxRoot}>
          <Modal.Dialog aria-label={open?.name ?? 'Image'}>
            {open ? (
              <motion.figure className={styles.lightbox} initial={LIGHTBOX.initial} animate={LIGHTBOX.animate} transition={LIGHTBOX.transition}>
                <figcaption className={styles.lightboxHead}>
                  <span className={styles.fileName}>{open.name}</span>
                  <IconButton label="Close" size={28} onPress={() => setOpen(null)}><X /></IconButton>
                </figcaption>
                <img className={styles.lightboxImage} src={slackFileUrl(itemId, open.id)} alt={open.name} />
              </motion.figure>
            ) : null}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </div>
  );
}
