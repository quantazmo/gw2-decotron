/**
 * ResetLayoutHandler
 * Handles ResetLayoutCommand.
 *
 * Replaces the LayoutStore state with the canonical default layout and
 * removes the persisted entry from localStorage (via LayoutRepository.clear).
 */

import { UILayout } from '../../domain/storage/UILayout';
import { LocalStorageRepository } from '../../infrastructure/repositories/LocalStorageRepository';
import { DockPanelLayoutStore } from '../../ui/stores/DockPanelLayoutStore';
import { ResetLayoutCommand } from '../commands/ResetLayoutCommand';

export class ResetLayoutHandler {
    _layoutStore: DockPanelLayoutStore;
    _repository: LocalStorageRepository | null;

    constructor(layoutStore: DockPanelLayoutStore, repository: LocalStorageRepository | null = null) {
        this._layoutStore = layoutStore;
        this._repository = repository;
    }

    /**
     * @param {import('../commands/ResetLayoutCommand.js').ResetLayoutCommand} _command
     */
    execute(_command: ResetLayoutCommand): void {
        return this.handle(_command);
    }

    /**
     * @param {import('../commands/ResetLayoutCommand.js').ResetLayoutCommand} _command
     */
    handle(_command: ResetLayoutCommand): void {
        // Replace store state with the default layout
        this._layoutStore.setState(new UILayout());

        // Remove the persisted layout so the next load also uses the default
        if (this._repository) {
            this._repository.clear(UILayout);
        }
    }
}
