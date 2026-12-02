/**
 * LayoutStore
 * Flux-pattern store for layout state.
 * Holds a LayoutConfiguration instance, notifies subscribers on change,
 * and publishes 'layout:changed' events via EventBus.
 */

import { Logger } from '../../application/Logger.js';
import { UILayout } from '../../domain/storage/UILayout.js';
import { LocalStorageRepository } from '../../infrastructure/repositories/LocalStorageRepository.js';

type LayoutStoreEventBus = { publish(eventType: string, data: unknown): void };

export class DockPanelLayoutStore {
    private _state: UILayout;
    private _listeners: Array<(state: UILayout) => void>;
    private _eventBus: LayoutStoreEventBus | null;
    private _repository: LocalStorageRepository | null;

    constructor(eventBus: LayoutStoreEventBus | null = null, repository: LocalStorageRepository | null = null) {
        this._state = new UILayout();
        this._listeners = [];
        this._eventBus = eventBus;
        this._repository = repository;
    }

    /**
     * Get the current LayoutConfiguration.
     * @returns {UILayout}
     */
    getState(): UILayout {
        return this._state;
    }

    /**
     * Replace the layout state and notify all subscribers.
     */
    setState(newLayout: UILayout): void {
        this._state = newLayout;
        this._notify(newLayout);
        if (this._repository) {
            this._repository.save(UILayout, newLayout);
        }
        if (this._eventBus) {
            this._eventBus.publish('layout:changed', newLayout);
        }
    }

    /**
     * Subscribe to layout state changes.
     * @param {Function} listener  Called with the new LayoutConfiguration on each change.
     * @returns {Function} Unsubscribe function
     */
    subscribe(listener: (state: UILayout) => void): () => void {
        if (typeof listener !== 'function') {
            throw new Error('Listener must be a function');
        }
        this._listeners.push(listener);
        return () => {
            this._listeners = this._listeners.filter(l => l !== listener);
        };
    }

    _notify(state: UILayout): void {
        this._listeners.forEach(listener => {
            try {
                listener(state);
            } catch (error) {
                Logger.error(this, 'Error in listener:', error);
            }
        });
    }
}
