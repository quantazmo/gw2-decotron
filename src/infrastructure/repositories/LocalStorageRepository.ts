import { Constructor, IStorageObject } from '../../domain/storage/IStorageObject';
import { Logger } from '../../application/Logger';

/**
 * Persists and restores user settings to/from localStorage.
 */
export class LocalStorageRepository {
    private readonly _storage?: Storage = localStorage;

    /**
     * Serialize settings and write them to localStorage.
     */
    save<T extends IStorageObject>(ctor: Constructor<T>, input: Partial<T>): void {
        if (!this._storage) return;

        try {
            const storageObject = new ctor(Object.assign(this.load(ctor), input));
            this._storage.setItem(storageObject.STORAGE_KEY, JSON.stringify(storageObject));
            Logger.debug(this, `Successfully saved ${ctor.name}`);

        } catch (err) {
            Logger.warn(this, `Failed to save ${ctor.name}:`, err instanceof Error ? err.message : String(err));
        }
    }

    /**
     * Read and deserialize storage object from localStorage.
     * Returns default value if the data is missing, corrupt, or invalid.
     */
    load<T extends IStorageObject>(ctor: Constructor<T>): T {
        const defaultValue = new ctor();
        if (!this._storage) return defaultValue;

        try {
            const raw = this._storage.getItem(defaultValue.STORAGE_KEY);
            if (!raw) return defaultValue;

            const parsed: Partial<T> = JSON.parse(raw);
            if (!parsed) return defaultValue;

            Logger.debug(this, `Successfully loaded ${ctor.name}`);
            return new ctor(parsed);
        } catch (err) {
            Logger.warn(this, `Failed to load ${ctor.name}, using defaults:`, err instanceof Error ? err.message : String(err));
            return defaultValue;
        }
    }

    /**
     * Remove the persisted storage object from localStorage.
     */
    clear<T extends IStorageObject>(ctor: Constructor<T>): void {
        const defaultValue = new ctor();
        if (!this._storage) return;

        try {
            this._storage.removeItem(defaultValue.STORAGE_KEY);
            Logger.debug(this, `Successfully cleared ${ctor.name}`);
        } catch (err) {
            Logger.warn(this, `Failed to clear ${ctor.name}:`, err instanceof Error ? err.message : String(err));
        }
    }
}
