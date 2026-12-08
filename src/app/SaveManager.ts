/** IndexedDB save slots (named, timestamped), .json export/import and localStorage settings. */
import { DEFAULT_SETTINGS } from '../shared/types/config';
import type { SaveSlot, SettingsConfig } from '../shared/types/config';
import type { SaveGame } from '../shared/types/protocol';
import type { SaveStore } from '../shared/types/save';

const DB_NAME = 'project-sovereign';
const SETTINGS_KEY = 'sovereign.settings.v2';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('saves')) db.createObjectStore('saves');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class SaveManager implements SaveStore {
  async list(): Promise<SaveSlot[]> {
    try {
      const db = await open();
      const all = await wrap(db.transaction('meta').objectStore('meta').getAll() as IDBRequest<SaveSlot[]>);
      db.close();
      return all.sort((a, b) => b.timestamp - a.timestamp);
    } catch {
      return [];
    }
  }

  async save(name: string, save: SaveGame, existingId?: string): Promise<SaveSlot> {
    const id = existingId ?? `slot-${Date.now().toString(36)}`;
    const slot: SaveSlot = { id, name, timestamp: Date.now(), kingdom: save.config.kingdomName, tick: save.world.tick, seed: save.config.seed };
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['saves', 'meta'], 'readwrite');
      tx.objectStore('saves').put(JSON.stringify({ ...save, name }), id);
      tx.objectStore('meta').put(slot, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return slot;
  }

  async load(id: string): Promise<SaveGame | null> {
    const db = await open();
    const raw = await wrap(db.transaction('saves').objectStore('saves').get(id) as IDBRequest<string | undefined>);
    db.close();
    return raw ? (JSON.parse(raw) as SaveGame) : null;
  }

  async remove(id: string): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['saves', 'meta'], 'readwrite');
      tx.objectStore('saves').delete(id);
      tx.objectStore('meta').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }

  exportJson(save: SaveGame): void {
    const blob = new Blob([JSON.stringify(save)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sovereign-${save.config.seed}-${save.world.tick}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async importJson(file: File): Promise<SaveGame> {
    const parsed = JSON.parse(await file.text()) as SaveGame;
    if (!parsed || typeof parsed.version !== 'number' || !parsed.world || !parsed.config) throw new Error('invalid');
    return parsed;
  }

  loadSettings(): SettingsConfig {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<SettingsConfig>) };
    } catch {
      /* ignore */
    }
    return { ...DEFAULT_SETTINGS };
  }

  saveSettings(s: SettingsConfig): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch {
      /* ignore */
    }
  }
}
