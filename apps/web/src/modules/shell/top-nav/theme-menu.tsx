import { Palette as PaletteIcon } from '@phosphor-icons/react';
import { MODES, PALETTES, setMode, setPalette, useTheme, type Mode, type Palette } from '../../../lib/theme/theme';
import { Segmented } from '../../../ui/segmented/segmented';
import { Select } from '../../../ui/select/select';
import field from '../../../ui/field/field.module.css';
import styles from './top-nav.module.css';

const MODE_LABEL: Record<Mode, string> = { system: 'System', light: 'Light', dark: 'Dark' };

export function ThemeMenu() {
  const theme = useTheme();
  return (
    <details className={styles.theme}>
      <summary aria-label="Appearance" title="Appearance"><PaletteIcon aria-hidden="true" /></summary>
      <div className={styles.themeMenu}>
        <div className={field.label}>Mode
          <Segmented label="Mode" size="sm" stretch value={theme.mode} onChange={setMode} options={MODES.map(m => ({ value: m, label: MODE_LABEL[m] }))} />
        </div>
        <label className={field.label}>Palette
          <Select block scale="sm" value={theme.palette} onChange={e => setPalette(e.target.value as Palette)}>
            {Object.entries(PALETTES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </label>
      </div>
    </details>
  );
}
