import { Button as HeroButton, Checkbox, Input, Popover, TextArea, TextField } from '@heroui/react';
import { At, Code, CodeBlock, LinkSimple, ListBullets, ListNumbers, PaperPlaneRight, Plus, Quotes, Smiley, TextAa, TextB, TextItalic, TextStrikethrough, X } from '@phosphor-icons/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useSWRConfig } from 'swr';
import { errorText } from '../../../../lib/api/client';
import { sendImages, sendReply } from '../../../../lib/api/slack-actions';
import { useSlackDirectory } from '../../../../lib/api/slack-directory';
import type { InboxItem, ItemMessage } from '../../../../lib/api/types';
import { safeHttp } from '../../../../lib/format/slack-text';
import { INBOX_KEY } from '../../../../lib/queries/use-inbox';
import { OverlaySurface } from '../../../../ui/motion/surface';
import { Tip } from '../../../../ui/tooltip/tip';
import type { SourceGroup } from '../../sources/source-groups';
import { ReactionPicker } from '../reaction-picker';
import { candidates, sources, type Candidate } from './candidates';
import { codeBlock, findTrigger, link, pieces, prefixLines, serialise, wrap, type Edit, type Token, type Trigger } from './editing';
import { PickerList } from './picker-list';
import styles from './composer.module.css';

type Props = { item: InboxItem; group: SourceGroup; names: Record<string, string>; onPosted: (m: ItemMessage) => void };
type Draft = { text: string; tokens: Token[] };
type Attached = { id: string; file: File; preview: string };

// DAR-546: the types the server accepts (it checks the bytes too)
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const base64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => reject(r.error ?? new Error('Could not read the image'));
  r.readAsDataURL(f);
});

const draftKey = (item: string, source: string) => `darbar.draft.${item}.${source}`;
function readDraft(key: string): Draft | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v && typeof v.text === 'string' && Array.isArray(v.tokens) ? { text: v.text, tokens: v.tokens.filter((t: Token) => typeof t?.text === 'string' && typeof t?.wire === 'string') } : null;
  } catch { return null; }
}

function Tool({ label, keys, onPress, children, isSelected }: { label: string; keys?: string; onPress: () => void; children: ReactNode; isSelected?: boolean }) {
  return (
    <Tip content={keys ? `${label} (${keys})` : label}>
      <HeroButton isIconOnly variant="ghost" size="sm" aria-label={label} aria-pressed={isSelected} className={styles.tool} data-on={isSelected || undefined}
        onPress={onPress} onPointerDown={e => e.preventDefault()}>{children}</HeroButton>
    </Tip>
  );
}

// Slack's thread composer: formatting bar, mention pills, @ # : pickers, Enter sends, Shift+Enter breaks a line.
// Sends only on Enter or the Send press; never on its own.
export function SlackComposer({ item, group, names, onPosted }: Props) {
  const { mutate } = useSWRConfig();
  const { directory } = useSlackDirectory();
  const key = draftKey(item.id, group.key);
  const [initial] = useState<Draft>(() => readDraft(key) ?? {
    text: item.replyDraft && group.sources.some(s => s.id === item.replyDraft!.sourceId) && !item.replyDraft.sentAt ? item.replyDraft.text : '',
    tokens: [],
  });
  const [text, setText] = useState(initial.text);
  const [tokens, setTokens] = useState<Token[]>(initial.tokens);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [active, setActive] = useState(0);
  const [toolbar, setToolbar] = useState(true);
  const [also, setAlso] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [images, setImages] = useState<Attached[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const channel = group.label.startsWith('#') ? group.label : null;
  const inThread = !!group.source.threadTs;
  const ready = (!!text.trim() || images.length > 0) && !busy;

  const src = useMemo(() => sources(directory, item, names), [directory, item, names]);
  const list = useMemo(() => (trigger ? candidates(trigger, src) : []), [trigger, src]);
  const tokensJson = JSON.stringify(tokens);

  // the draft autosaves per thread (a per-viewer convenience); an empty box clears it
  useEffect(() => {
    const id = setTimeout(() => {
      try { if (text.trim()) localStorage.setItem(key, JSON.stringify({ text, tokens: JSON.parse(tokensJson) })); else localStorage.removeItem(key); } catch { /* storage blocked */ }
    }, 400);
    return () => clearTimeout(id);
  }, [key, text, tokensJson]);

  // previews are object URLs: free them when they leave and when the composer goes
  const held = useRef<Attached[]>([]);
  held.current = images;
  useEffect(() => () => { for (const a of held.current) URL.revokeObjectURL(a.preview); }, []);
  function attach(files: Iterable<File>) {
    const add = [...files].filter(f => IMAGE_TYPES.includes(f.type))
      .map(file => ({ id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`, file, preview: URL.createObjectURL(file) }));
    if (add.length) { setImages(i => [...i, ...add]); setAlso(false); }
    return add.length;
  }
  function detach(id: string) {
    setImages(i => { const gone = i.find(a => a.id === id); if (gone) URL.revokeObjectURL(gone.preview); return i.filter(a => a.id !== id); });
  }
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (attach(e.clipboardData.files)) e.preventDefault();
  }
  function onDrop(e: DragEvent<HTMLDivElement>) {
    setDragging(false);
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    attach(e.dataTransfer.files);
  }

  // the caret lands in the same commit as the text, so keys typed right after a pick go where they should
  const pending = useRef<Edit | null>(null);
  useLayoutEffect(() => {
    const e = pending.current, el = area.current;
    if (!e || !el) return;
    pending.current = null;
    el.focus();
    el.setSelectionRange(e.selStart, e.selEnd);
    if (back.current) back.current.scrollTop = el.scrollTop;
  }, [text]);
  function apply(e: Edit) {
    pending.current = e;
    setText(e.text);
  }
  const sel = () => { const el = area.current!; return [el.selectionStart, el.selectionEnd] as const; };
  const fmt = (open: string, close?: string) => { const [s, e] = sel(); apply(wrap(text, s, e, open, close)); };
  const lines = (prefix: (i: number) => string) => { const [s, e] = sel(); apply(prefixLines(text, s, e, prefix)); };

  function sync() {
    const el = area.current;
    if (!el) return;
    if (back.current) back.current.scrollTop = el.scrollTop;
    const t = findTrigger(el.value, el.selectionStart);
    setTrigger(prev => (prev?.kind === t?.kind && prev?.start === t?.start && prev?.query === t?.query ? prev : t));
    setActive(0);
  }

  function choose(c: Candidate) {
    if (!trigger) return;
    const el = area.current!;
    const caret = el.selectionStart;
    const next = text.slice(0, trigger.start) + c.insert + ' ' + text.slice(caret);
    if (c.token) setTokens(t => [...t.filter(x => x.text !== c.token!.text), c.token!]);
    setTrigger(null);
    const at = trigger.start + c.insert.length + 1;
    apply({ text: next, selStart: at, selEnd: at });
  }

  function insertAtCaret(s: string) {
    const [a, b] = sel();
    apply({ text: text.slice(0, a) + s + text.slice(b), selStart: a + s.length, selEnd: a + s.length });
    requestAnimationFrame(sync);
  }

  async function send() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const body = serialise(text.trim(), tokens);
      const res = images.length
        ? await sendImages({ itemId: item.id, sourceKey: group.key, ...(body ? { text: body } : {}),
          files: await Promise.all(images.map(async a => ({ name: a.file.name || 'image', type: a.file.type, data: await base64(a.file) }))) })
        : await sendReply({ itemId: item.id, sourceKey: group.key, text: body, ...(inThread && channel && also ? { alsoToChannel: true } : {}) });
      if (res?.message) onPosted(res.message);
      for (const a of images) URL.revokeObjectURL(a.preview);
      setImages([]);
      setText(''); setTokens([]); setAlso(false); setTrigger(null);
      try { localStorage.removeItem(key); } catch { /* storage blocked */ }
      await mutate(INBOX_KEY);
      if (res?.warning) setError(res.warning);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    if (trigger && list.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % list.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i - 1 + list.length) % list.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(list[active] ?? list[0]!); return; }
    }
    if (e.key === 'Escape') { e.preventDefault(); if (trigger) setTrigger(null); else area.current?.blur(); return; }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); return; }
    if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); fmt('*'); return; }
    if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); fmt('_'); return; }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'x') { e.preventDefault(); fmt('~'); return; }
  }

  const shown = pieces(text, tokens);
  const placeholder = inThread ? 'Reply…' : `Message ${group.label}`;
  return (
    <form className={styles.composer} data-slack-composer="" onSubmit={e => { e.preventDefault(); void send(); }}>
      {trigger && list.length ? <PickerList kind={trigger.kind} items={list} active={active} onHover={setActive} onChoose={choose} /> : null}
      <div className={styles.box} data-busy={busy || undefined} data-dragging={dragging || undefined}
        onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={onDrop}>
        {toolbar ? (
          <div className={styles.toolbar} role="toolbar" aria-label="Formatting">
            <Tool label="Bold" keys="⌘B" onPress={() => fmt('*')}><TextB weight="bold" /></Tool>
            <Tool label="Italic" keys="⌘I" onPress={() => fmt('_')}><TextItalic /></Tool>
            <Tool label="Strikethrough" keys="⌘⇧X" onPress={() => fmt('~')}><TextStrikethrough /></Tool>
            <span className={styles.rule} />
            <Popover isOpen={linkOpen} onOpenChange={o => { setLinkOpen(o); if (!o) setUrl(''); }}>
              <Tip content="Link"><HeroButton isIconOnly variant="ghost" size="sm" aria-label="Link" className={styles.tool} onPointerDown={e => e.preventDefault()}><LinkSimple /></HeroButton></Tip>
              <Popover.Content placement="top start" offset={8}>
                <OverlaySurface className={styles.linkPop}>
                  <Popover.Dialog aria-label="Add a link">
                    <form className={styles.linkForm} onSubmit={e => { e.preventDefault(); const u = safeHttp(url.trim()); if (!u) return; const [s, en] = sel(); setLinkOpen(false); setUrl(''); apply(link(text, s, en, u)); }}>
                      <TextField aria-label="Link" value={url} onChange={setUrl} autoFocus><Input placeholder="https://" className={styles.linkInput} /></TextField>
                      <HeroButton type="submit" size="sm" variant="primary" isDisabled={!safeHttp(url.trim())}>Save</HeroButton>
                    </form>
                  </Popover.Dialog>
                </OverlaySurface>
              </Popover.Content>
            </Popover>
            <span className={styles.rule} />
            <Tool label="Numbered list" onPress={() => lines(i => `${i + 1}. `)}><ListNumbers /></Tool>
            <Tool label="Bulleted list" onPress={() => lines(() => '• ')}><ListBullets /></Tool>
            <span className={styles.rule} />
            <Tool label="Code" onPress={() => fmt('`')}><Code /></Tool>
            <Tool label="Code block" onPress={() => { const [s, e] = sel(); apply(codeBlock(text, s, e)); }}><CodeBlock /></Tool>
            <Tool label="Quote" onPress={() => lines(() => '> ')}><Quotes /></Tool>
          </div>
        ) : null}
        <div className={styles.field}>
          <div className={styles.backdrop} ref={back} aria-hidden="true">
            {shown.map((p, i) => p.pill ? <mark key={i} className={styles.pill} data-kind={p.pill}>{p.text}</mark> : <span key={i}>{p.text}</span>)}
            {'​'}
          </div>
          <TextField aria-label={inThread ? 'Reply in thread' : `Message ${group.label}`} value={text} onChange={v => { setText(v); requestAnimationFrame(sync); }} isDisabled={busy} className={styles.textField}>
            <TextArea
              ref={area}
              className={styles.input}
              rows={1}
              placeholder={placeholder}
              data-keys-own=""
              role="combobox"
              aria-expanded={!!(trigger && list.length)}
              aria-autocomplete="list"
              aria-controls="slack-picker"
              aria-activedescendant={trigger && list[active] ? `pick-${list[active]!.key}` : undefined}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onKeyUp={e => { if (e.key.startsWith('Arrow') && !(trigger && list.length)) sync(); }}
              onClick={sync}
              onScroll={() => { if (back.current && area.current) back.current.scrollTop = area.current.scrollTop; }}
              onBlur={() => setTimeout(() => setTrigger(null), 120)}
            />
          </TextField>
        </div>
        {images.length ? (
          <ul className={styles.attached} aria-label="Attached images">
            {images.map(a => (
              <li key={a.id} className={styles.thumb}>
                <img src={a.preview} alt={a.file.name} />
                <Tip content="Remove"><HeroButton isIconOnly size="sm" variant="ghost" aria-label={`Remove ${a.file.name}`} className={styles.thumbRemove} isDisabled={busy} onPress={() => detach(a.id)}><X weight="bold" /></HeroButton></Tip>
              </li>
            ))}
          </ul>
        ) : null}
        <div className={styles.bottom}>
          <input ref={picker} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden onChange={e => { attach(e.currentTarget.files ?? []); e.currentTarget.value = ''; }} />
          <Tip content="Attach images (or paste, or drop)"><HeroButton isIconOnly variant="ghost" size="sm" aria-label="Attach images" className={styles.round} isDisabled={busy} onPress={() => picker.current?.click()}><Plus weight="bold" /></HeroButton></Tip>
          <Tool label={toolbar ? 'Hide formatting' : 'Show formatting'} isSelected={toolbar} onPress={() => setToolbar(t => !t)}><TextAa /></Tool>
          <span className={styles.emojiBtn}><ReactionPicker label="Emoji" icon={<Smiley />} onPick={n => insertAtCaret(`:${n}: `)} /></span>
          <Tool label="Mention someone" onPress={() => { const [a] = sel(); const pre = a > 0 && !/\s/.test(text[a - 1]!) ? ' @' : '@'; insertAtCaret(pre); }}><At /></Tool>
          <span className={styles.spacer} />
          {inThread && channel ? (
            <Checkbox className={styles.also} isSelected={also} onChange={setAlso} isDisabled={busy || images.length > 0}>
              <Checkbox.Control className={styles.square}><Checkbox.Indicator /></Checkbox.Control>
              <Checkbox.Content>Also send to {channel}</Checkbox.Content>
            </Checkbox>
          ) : null}
          <Tip content="Send (Enter)">
            <HeroButton isIconOnly size="sm" aria-label="Send" className={styles.send} data-ready={ready || undefined} isDisabled={!ready} onPress={() => void send()}><PaperPlaneRight weight="fill" /></HeroButton>
          </Tip>
        </div>
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </form>
  );
}
