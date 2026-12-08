/**
 * The part of the save store that the UI is allowed to see.
 *
 * Lives in `shared/` so `ui/PauseAndSettings.ts` can be typed against it without importing the app
 * layer (the architecture gate forbids `ui/` -> `app/`). `app/SaveManager` implements it; the UI never
 * learns that the implementation happens to use IndexedDB. Handy side effect: the save panel can be
 * tested with a plain object literal.
 */
import type { SaveSlot, SettingsConfig } from './config';
import type { SaveGame } from './protocol';

export interface SaveStore {
  list(): Promise<SaveSlot[]>;
  load(id: string): Promise<SaveGame | null>;
  save(name: string, save: SaveGame, existingId?: string): Promise<SaveSlot>;
  remove(id: string): Promise<void>;
  exportJson(save: SaveGame): void;
  importJson(file: File): Promise<SaveGame>;
  loadSettings(): SettingsConfig;
  saveSettings(s: SettingsConfig): void;
}
