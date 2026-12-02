/**
 * ApplicationInitializer
 * Bootstraps the refactored architecture
 * Sets up AppService, stores, and event bindings
 * 
 * NOTE: Domain classes use CommonJS exports, so they cannot be imported directly
 * in ES modules. They are instantiated server-side or deferred until needed.
 */

import { AppStore, appStore } from '../ui/stores/AppStore';
import { ZoomStore, zoomStore } from '../ui/stores/ZoomStore';
import { SelectionStore } from '../ui/stores/SelectionStore';
import { EventBus, eventBus } from '../ui/EventBus';
import { InfrastructureFactory } from '../infrastructure/InfrastructureFactory';
import { HomesteadLayout } from '../domain/HomesteadLayout';
import { AppService } from '../application/AppService';
import { DockPanelLayoutStore } from '../ui/stores/DockPanelLayoutStore';
import { DockManager } from '../ui/components/DockManager';
import { ResizeDockHandler } from '../application/handlers/ResizeDockHandler';
import { ResetLayoutHandler } from '../application/handlers/ResetLayoutHandler';
import { UndoRedoManager } from '../application/UndoRedoManager';
import { SwitchMapHandler } from '../application/handlers/SwitchMapHandler';
import { ToggleLayerVisibilityHandler } from '../application/handlers/ToggleLayerVisibilityHandler';
import { DeleteLayerHandler } from '../application/handlers/DeleteLayerHandler';
import { CreateLayerHandler } from '../application/handlers/CreateLayerHandler';
import { UpdateDecorationHandler } from '../application/handlers/UpdateDecorationHandler';
import { UpdateDecorationsHandler } from '../application/handlers/UpdateDecorationsHandler';
import { MoveDecorationsHandler } from '../application/handlers/MoveDecorationsHandler';
import { CopyDecorationsHandler } from '../application/handlers/CopyDecorationsHandler';
import { MergeLayerHandler } from '../application/handlers/MergeLayerHandler';
import { DeleteDecorationsHandler } from '../application/handlers/DeleteDecorationsHandler';
import { ExportLayersHandler } from '../application/handlers/ExportLayersHandler';
import { ExportDialog } from '../ui/components/ExportDialog';
import { CraftMissingDecorationsDialog } from '../ui/components/CraftMissingDecorationsDialog';
import { ConfirmDialog } from '../ui/components/ConfirmDialog';
import { ContextMenu } from '../ui/components/ContextMenu';
import { DecorationInfoDialog } from '../ui/components/DecorationInfoDialog';
import { DecorationListPanel } from '../ui/components/DecorationListPanel';
import { SettingsDialog } from '../ui/components/SettingsDialog';
import { ThemeManager } from '../ui/ThemeManager';
import { ToolModeStore } from '../ui/stores/ToolModeStore';
import { Layer } from '../domain/Layer';
import { Decoration } from '../domain/Decoration';
import { WorldCoordinate } from '../domain/WorldCoordinate';
import { AccountDecorationInventory } from '../domain/AccountDecorationInventory';
import { MapType } from '../domain/MapType';
import type { UndoRecord } from '../application/UndoRecord';
import { LocalStorageRepository } from '../infrastructure/repositories/LocalStorageRepository';
import { UserSettings } from '../domain/storage/UserSettings';
import { Logger } from '../application/Logger';
import { UILayout } from '../domain/storage/UILayout';

declare global {
    interface Window {
        requireCommand?: (name: string) => new (data: Record<string, unknown>) => { constructor: { name: string } };
        requireQuery?: (name: string) => new (data: Record<string, unknown>) => { constructor: { name: string } };
    }
}

type UndoExecutor = { undo(record: UndoRecord): void; redo(record: UndoRecord): void };

interface ApplicationContext {
    appService: AppService;
    infrastructure: InfrastructureFactory;
    mapRepository: ReturnType<InfrastructureFactory['getMapRepository']>;
    appStore: AppStore;
    zoomStore: ZoomStore;
    selectionStore: SelectionStore;
    eventBus: EventBus;
    homesteadLayout: HomesteadLayout;
    xmlAdapter: ReturnType<InfrastructureFactory['getLayoutAdapter']>;
    layoutStore?: DockPanelLayoutStore;
    undoRedoManager?: UndoRedoManager;
    undoExecutors?: Record<string, UndoExecutor>;
    contextMenu?: ContextMenu;
    _keydownHandler?: (event: KeyboardEvent) => void;
    exportDialog?: ExportDialog;
    craftMissingDecorationsDialog?: CraftMissingDecorationsDialog;
    storageRepository?: LocalStorageRepository;
    settingsDialog?: SettingsDialog;
    themeManager?: ThemeManager;
    accountDecorationInventory?: AccountDecorationInventory | null;
    confirmDialog?: ConfirmDialog;
    toolModeStore?: ToolModeStore;
    dockManager?: DockManager;
    decorationListPanel?: DecorationListPanel;
}

interface DecorationUndoDTO {
    id: string | number;
    uid?: string;
    name: string;
    position: { x: number; y: number; z?: number; rotation?: number };
    rotation: number;
    rotX?: number;
    rotZ?: number;
    scale: number;
}

const FILENAME = 'ApplicationInitializer';

/**
 * Initialize the entire application with refactored architecture
 * Async function that initializes AppService and all stores
 */
export async function initializeApplication(): Promise<ApplicationContext> {
    Logger.info(FILENAME, '🚀 Starting application initialization...');

    Logger.info(FILENAME, '  ↳ Creating InfrastructureFactory...');
    const infrastructure = new InfrastructureFactory();

    Logger.info(FILENAME, '  ↳ Initializing infrastructure adapters and repositories...');
    const xmlAdapter = infrastructure.getLayoutAdapter();
    const mapRepository = infrastructure.getMapRepository();

    Logger.info(FILENAME, '  ↳ Creating HomesteadLayout...');
    const homesteadLayout = new HomesteadLayout('default', 'New Layout');

    Logger.info(FILENAME, '  ↳ Getting singleton stores...');
    const appStoreInstance = appStore; // Use singleton from AppStore
    const zoomStoreInstance = zoomStore; // Use singleton from ZoomStore
    const selectionStore = new SelectionStore();

    Logger.info(FILENAME, '  ↳ Creating AppService...');
    const appService = await AppService.createAsync(homesteadLayout, xmlAdapter);

    Logger.info(FILENAME, '  ↳ Setting AppStore on AppService...');
    appService.setAppStore(appStoreInstance);

    Logger.info(FILENAME, '  ↳ Re-registering ToggleLayerVisibilityHandler with SelectionStore...');
    appService.registerCommandHandler('ToggleLayerVisibilityCommand', new ToggleLayerVisibilityHandler(homesteadLayout, selectionStore));

    const context: ApplicationContext = {
        appService,
        infrastructure,
        mapRepository,
        appStore: appStoreInstance,
        zoomStore: zoomStoreInstance,
        selectionStore,
        contextMenu: new ContextMenu(),
        eventBus,
        homesteadLayout,
        xmlAdapter
    };


    Logger.info(FILENAME, '  ↳ Creating LocalStorageRepository...');
    const storageRepository = new LocalStorageRepository();

    Logger.info(FILENAME, '  ↳ Creating LayoutStore...');
    const layoutStore = new DockPanelLayoutStore(eventBus, storageRepository);

    Logger.info(FILENAME, '  ↳ Restoring saved layout from localStorage...');
    const savedLayout = storageRepository.load(UILayout);
    layoutStore.setState(savedLayout);
    eventBus.publish('layout:restored', savedLayout);

    context.layoutStore = layoutStore;

    Logger.info(FILENAME, '  ↳ Registering layout command handlers...');
    appService.registerCommandHandler('ResizeDockCommand', new ResizeDockHandler(layoutStore));
    appService.registerCommandHandler('ResetLayoutCommand', new ResetLayoutHandler(layoutStore, storageRepository));

    Logger.info(FILENAME, '  ↳ Creating UndoRedoManager...');
    const undoRedoManager = new UndoRedoManager();
    context.undoRedoManager = undoRedoManager;

    Logger.info(FILENAME, '  ↳ Registering SwitchMapHandler...');
    appService.registerCommandHandler('SwitchMapCommand', new SwitchMapHandler(homesteadLayout, xmlAdapter, undoRedoManager));

    Logger.info(FILENAME, '  ↳ Re-registering DeleteLayerHandler with SelectionStore + UndoRedoManager...');
    appService.registerCommandHandler('DeleteLayerCommand', new DeleteLayerHandler(homesteadLayout, selectionStore, undoRedoManager));

    Logger.info(FILENAME, '  ↳ Re-registering CreateLayerHandler with UndoRedoManager...');
    appService.registerCommandHandler('CreateLayerCommand', new CreateLayerHandler(homesteadLayout, undoRedoManager));

    Logger.info(FILENAME, '  ↳ Registering MoveDecorationsHandler...');
    appService.registerCommandHandler('MoveDecorationsCommand', new MoveDecorationsHandler(homesteadLayout, undoRedoManager));

    Logger.info(FILENAME, '  ↳ Registering UpdateDecorationHandler with UndoRedoManager...');
    appService.registerCommandHandler('UpdateDecorationCommand', new UpdateDecorationHandler(homesteadLayout, undoRedoManager));
    appService.registerCommandHandler('UpdateDecorationsCommand', new UpdateDecorationsHandler(homesteadLayout, undoRedoManager));

    appService.registerCommandHandler('CopyDecorationsCommand', new CopyDecorationsHandler(homesteadLayout, undoRedoManager));

    Logger.info(FILENAME, '  ↳ Registering MergeLayerHandler...');
    appService.registerCommandHandler('MergeLayerCommand', new MergeLayerHandler(homesteadLayout, selectionStore, undoRedoManager));

    Logger.info(FILENAME, '  ↳ Registering DeleteDecorationsHandler...');
    appService.registerCommandHandler('DeleteDecorationsCommand', new DeleteDecorationsHandler(homesteadLayout, selectionStore, undoRedoManager));

    Logger.info(FILENAME, '  ↳ Registering ExportLayersHandler...');
    appService.registerCommandHandler('ExportLayersCommand', new ExportLayersHandler(appStoreInstance));

    // Wire undo/redo execution for DELETE_LAYER records
    // When undo returns a DELETE_LAYER record, re-add the deleted layer with its decorations.
    // When redo returns a DELETE_LAYER record, re-delete the layer.
    Logger.info(FILENAME, '  ↳ Registering undo executors...');
    const undoExecutors: Record<string, UndoExecutor> = {
        DeleteLayerCommand: {
            undo(record) {
                const { layerId, layerName, isVisible, wasActive, decorations } = record.reverseData as unknown as {
                    layerId: string; layerName: string; isVisible: boolean; wasActive: boolean; decorations: DecorationUndoDTO[];
                };
                const layer = new Layer(layerId, layerName, isVisible);
                for (const dto of decorations) {
                    const position = new WorldCoordinate(
                        dto.position.x, dto.position.y,
                        dto.position.z || 0, dto.position.rotation || 0
                    );
                    const decoration = new Decoration(dto.id, dto.name, position, dto.rotation, dto.scale);
                    if (dto.uid) decoration.uid = dto.uid; // restore internal uid
                    layer.addDecoration(decoration);
                }
                homesteadLayout.addLayer(layer);
                if (wasActive) {
                    homesteadLayout.setActiveLayer(layerId);
                }
                appStoreInstance.dispatch('CREATE_LAYER', layer);
            },
            redo(record) {
                const { layerId } = record.forwardData as { layerId: string };
                appService.execute({ type: 'DeleteLayerCommand', payload: { layerId } });
            }
        },
        MoveDecorationsCommand: {
            undo(record) {
                // reverseData.sourceMapping is { decorationId: sourceLayerId }
                // reverseData.originalIndices is { decorationId: index }
                const { sourceMapping, originalIndices } = record.reverseData as unknown as {
                    sourceMapping: Record<string, string>; originalIndices?: Record<string, number>;
                };
                // Sort by original index descending so earlier inserts don't shift later ones
                const entries = Object.entries(sourceMapping)
                    .map(([id, layerId]) => ({ id, layerId, index: (originalIndices && originalIndices[id] !== undefined) ? originalIndices[id] : -1 }))
                    .sort((a, b) => a.index - b.index);
                for (const { id, layerId, index } of entries) {
                    // Remove from current layer
                    const currentLayer = homesteadLayout.getDecorationLayer(id);
                    if (currentLayer) {
                        const decoration = currentLayer.getDecoration(id);
                        if (!decoration) continue;
                        currentLayer.removeDecoration(id);
                        const targetLayer = homesteadLayout.getLayer(layerId);
                        if (targetLayer) {
                            if (index >= 0) {
                                targetLayer.insertDecorationAt(decoration, index);
                            } else {
                                targetLayer.addDecoration(decoration);
                            }
                        }
                    }
                }
                appStoreInstance.dispatch('MOVE_DECORATIONS', { sourceMapping });
            },
            redo(record) {
                const { decorationIds, targetLayerId } = record.forwardData as { decorationIds: string[]; targetLayerId: string };
                homesteadLayout.moveDecorations(decorationIds, targetLayerId);
                appStoreInstance.dispatch('MOVE_DECORATIONS', { decorationIds, targetLayerId });
            }
        },
        CreateLayerCommand: {
            undo(record) {
                const { layerId } = record.reverseData as { layerId: string };
                homesteadLayout.removeLayer(layerId);
                appStoreInstance.dispatch('DELETE_LAYER', layerId);
            },
            redo(record) {
                const { layerId, layerName, isVisible } = record.forwardData as { layerId: string; layerName: string; isVisible: boolean };
                const layer = new Layer(layerId, layerName, isVisible);
                homesteadLayout.addLayer(layer);
                appStoreInstance.dispatch('CREATE_LAYER', layer);
            }
        },
        UpdateDecorationCommand: {
            undo(record) {
                appService.execute({
                    type: 'UpdateDecorationCommand',
                    payload: { ...record.reverseData, recordUndo: false }
                });
            },
            redo(record) {
                appService.execute({
                    type: 'UpdateDecorationCommand',
                    payload: { ...record.forwardData, recordUndo: false }
                });
            }
        },
        UpdateDecorationsCommand: {
            undo(record) {
                appService.execute({
                    type: 'UpdateDecorationsCommand',
                    payload: { ...(record.reverseData as object), recordUndo: false }
                });
            },
            redo(record) {
                appService.execute({
                    type: 'UpdateDecorationsCommand',
                    payload: { ...(record.forwardData as object), recordUndo: false }
                });
            }
        },
        DeleteDecorationsCommand: {
            undo(record) {
                // Restore deleted decorations to their original layers at original indices
                const { removedData } = record.reverseData as unknown as {
                    removedData: Record<string, { sourceLayerId: string; decoration: DecorationUndoDTO; originalIndex: number }>;
                };
                // Sort by original index ascending so earlier positions are inserted first
                const entries = Object.entries(removedData)
                    .map(([id, data]) => ({ id, ...data }))
                    .sort((a, b) => (a.originalIndex ?? -1) - (b.originalIndex ?? -1));
                for (const { id, sourceLayerId, decoration: dto, originalIndex } of entries) {
                    const layer = homesteadLayout.getLayer(sourceLayerId);
                    if (layer) {
                        const position = new WorldCoordinate(
                            dto.position.x, dto.position.y,
                            dto.position.z || 0, dto.position.rotation || 0
                        );
                        const decoration = new Decoration(dto.id, dto.name, position, dto.rotation, dto.scale);
                        if (dto.uid) decoration.uid = dto.uid; // restore internal uid
                        if (originalIndex >= 0) {
                            layer.insertDecorationAt(decoration, originalIndex);
                        } else {
                            layer.addDecoration(decoration);
                        }
                    }
                }
                appStoreInstance.dispatch('DELETE_DECORATIONS', { restored: true });
            },
            redo(record) {
                const { decorationIds } = record.forwardData as { decorationIds: string[] };
                homesteadLayout.removeDecorations(decorationIds);
                appStoreInstance.dispatch('DELETE_DECORATIONS', { decorationIds });
            }
        },
        CopyDecorationsCommand: {
            undo(record) {
                const { decorationIds } = record.reverseData as unknown as { decorationIds: string[] };
                homesteadLayout.removeDecorations(decorationIds);
                appStoreInstance.dispatch('DELETE_DECORATIONS', { decorationIds });
            },
            redo(record) {
                const { targetLayerId, decorations } = record.forwardData as unknown as {
                    targetLayerId: string;
                    decorations: DecorationUndoDTO[];
                };
                for (const dto of decorations) {
                    const position = new WorldCoordinate(
                        dto.position.x, dto.position.y,
                        dto.position.z || 0, dto.position.rotation || 0
                    );
                    const decoration = new Decoration(dto.id, dto.name, position, dto.rotation, dto.scale);
                    if (dto.uid) decoration.uid = dto.uid;
                    decoration.rotX = dto.rotX || 0;
                    decoration.rotZ = dto.rotZ || 0;
                    homesteadLayout.addDecorationToLayer(targetLayerId, decoration);
                }
                appStoreInstance.dispatch('SET_DIRTY', true);
            }
        },
        MergeLayerCommand: {
            undo(record) {
                // Re-create the source layer with its original decorations,
                // removing those decorations from the target layer first.
                const { sourceLayerId, sourceLayerName, sourceLayerIsVisible, wasActive, targetLayerId, decorationDTOs } = record.reverseData as unknown as {
                    sourceLayerId: string; sourceLayerName: string; sourceLayerIsVisible: boolean; wasActive: boolean;
                    targetLayerId: string; decorationDTOs: DecorationUndoDTO[];
                };
                const layer = new Layer(sourceLayerId, sourceLayerName, sourceLayerIsVisible);
                for (const dto of decorationDTOs) {
                    const position = new WorldCoordinate(
                        dto.position.x, dto.position.y,
                        dto.position.z || 0, dto.position.rotation || 0
                    );
                    const decoration = new Decoration(dto.id, dto.name, position, dto.rotation, dto.scale);
                    if (dto.uid) decoration.uid = dto.uid;
                    // Remove from target layer if present (use uid — the Layer Map key)
                    const targetLayer = homesteadLayout.getLayer(targetLayerId);
                    const lookupKey = String(dto.uid || dto.id);
                    if (targetLayer && targetLayer.getDecoration(lookupKey)) {
                        targetLayer.removeDecoration(String(lookupKey));
                    }
                    layer.addDecoration(decoration);
                }
                homesteadLayout.addLayer(layer);
                if (wasActive) {
                    homesteadLayout.setActiveLayer(sourceLayerId);
                }
                appStoreInstance.dispatch('CREATE_LAYER', layer);
            },
            redo(record) {
                const { sourceLayerId, targetLayerId } = record.forwardData as { sourceLayerId: string; targetLayerId: string };
                appService.execute({ type: 'MergeLayerCommand', payload: { sourceLayerId, targetLayerId } });
            }
        }
    };
    context.undoExecutors = undoExecutors;

    // Wire undo/redo execution via EventBus
    // When 'undo:requested' is published, pop from undo stack and execute reverse
    // When 'redo:requested' is published, pop from redo stack and execute forward
    Logger.info(FILENAME, '  ↳ Wiring undo/redo execution via EventBus...');
    eventBus.subscribe('undo:requested', () => {
        const record = undoRedoManager.undo();
        if (record && undoExecutors[record.commandType]) {
            undoExecutors[record.commandType].undo(record);
        }
    });
    eventBus.subscribe('redo:requested', () => {
        const record = undoRedoManager.redo();
        if (record && undoExecutors[record.commandType]) {
            undoExecutors[record.commandType].redo(record);
        }
    });

    // Centralized keyboard shortcut handler (T056)
    Logger.info(FILENAME, '  ↳ Setting up centralized keyboard shortcuts...');
    const keydownHandler = (e: KeyboardEvent) => {
        // Skip when focus is in input, textarea, or contenteditable
        const target = e.target;
        if (target instanceof HTMLElement &&
            (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
            return;
        }

        // Ctrl+Z (or Cmd+Z on Mac) → Undo
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'z') {
            e.preventDefault();
            eventBus.publish('undo:requested');
            return;
        }

        // Ctrl+Y or Ctrl+Shift+Z → Redo
        if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
            e.preventDefault();
            eventBus.publish('redo:requested');
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'z') {
            e.preventDefault();
            eventBus.publish('redo:requested');
            return;
        }

        // Ctrl+1–9 → Move selected decorations to Nth layer by panel order
        if ((e.ctrlKey || e.metaKey) && e.key >= '1' && e.key <= '9') {
            const layerIndex = parseInt(e.key, 10) - 1;
            const layers = appStoreInstance.getState().layers || [];
            if (layerIndex < layers.length && selectionStore.getSelectionCount() > 0) {
                e.preventDefault();
                const targetLayer = layers[layerIndex];
                const selectedIds = selectionStore.getSelectedIds();
                appService.execute({
                    type: 'MoveDecorationsCommand',
                    payload: { decorationIds: selectedIds, targetLayerId: targetLayer.id }
                });
            }
            return;
        }

        // Delete/Backspace → Delete selected decorations (T083)
        if (e.key === 'Delete' || e.key === 'Backspace') {
            const selectedIds = selectionStore.getSelectedIds();
            if (selectedIds.length > 0) {
                e.preventDefault();
                eventBus.publish('confirm:deleteDecorations', { decorationIds: selectedIds });
            }
            return;
        }

        // Escape → Clear selection and close context menu (T084)
        if (e.key === 'Escape') {
            if (context.contextMenu && context.contextMenu.isVisible()) {
                context.contextMenu.hide();
            }
            selectionStore.clearSelection();
            return;
        }
    };
    document.addEventListener('keydown', keydownHandler);
    context._keydownHandler = keydownHandler;

    Logger.info(FILENAME, '  ↳ Creating ExportDialog...');
    const exportDialog = new ExportDialog();
    context.exportDialog = exportDialog;
    eventBus.subscribe('ribbon:export-requested', async () => {
        const state = appStoreInstance.getState();
        const layers = state.layers || [];
        const selectedLayerIds = await exportDialog.show(layers);
        if (!selectedLayerIds) return;
        try {
            await appService.execute({
                type: 'ExportLayersCommand',
                payload: { selectedLayerIds }
            });
        } catch (err) {
            Logger.error(FILENAME, '❌ Export failed:', err);
            eventBus.publish('ERROR', { message: 'Failed to export layers' });
        }
    });

    Logger.info(FILENAME, '  ↳ Creating CraftMissingDecorationsDialog...');
    const craftMissingDecorationsDialog = new CraftMissingDecorationsDialog();
    context.craftMissingDecorationsDialog = craftMissingDecorationsDialog;
    eventBus.subscribe<{ layout: HomesteadLayout | null }>('ribbon:report-requested', async ({ layout }) => {
        if (!layout) return;
        const mapName = layout.map?.name ?? '—';
        const layers = layout.layers ? Array.from(layout.layers.values()) : [];
        await craftMissingDecorationsDialog.show(mapName, layers, context.accountDecorationInventory ?? null);
    });

    Logger.info(FILENAME, '  ↳ Creating SettingsDialog...');
    const settingsDialog = new SettingsDialog(() => {
        appService.execute({ type: 'ResetLayoutCommand', payload: {} });
    });
    const themeManager = new ThemeManager();
    context.storageRepository = storageRepository;
    context.settingsDialog = settingsDialog;
    context.themeManager = themeManager;

    const userSettings = storageRepository.load(UserSettings);

    // Apply saved theme immediately on startup
    themeManager.apply(userSettings.theme);

    let inventoryRequestId = 0;
    const refreshAccountDecorationInventory = async (apiKey: string): Promise<void> => {
        const requestId = ++inventoryRequestId;
        context.accountDecorationInventory = null;
        context.decorationListPanel?.setAccountInventory(null);
        if (appStoreInstance.getState().mapType !== MapType.Homestead) return;
        if (!apiKey) {
            const emptyInventory = new AccountDecorationInventory([]);
            context.accountDecorationInventory = emptyInventory;
            context.decorationListPanel?.setAccountInventory(emptyInventory);
            return;
        }

        try {
            const apiAdapter = infrastructure.getApiAdapter();
            const entries = await apiAdapter.getAccountHomesteadDecorations(apiKey);
            if (requestId !== inventoryRequestId) return;
            if (Array.isArray(entries)) {
                context.accountDecorationInventory = new AccountDecorationInventory(entries);
                Logger.info(FILENAME, `  ↳ Account inventory loaded: ${context.accountDecorationInventory.size} decoration type(s)`);
            }
        } catch (err) {
            if (requestId !== inventoryRequestId) return;
            Logger.warn(FILENAME, '⚠️  Failed to load account decoration inventory:', err instanceof Error ? err.message : String(err));
        }
        context.decorationListPanel?.setAccountInventory(context.accountDecorationInventory ?? null);
    };

    let inventoryMapType = appStoreInstance.getState().mapType;
    appStoreInstance.subscribe((state) => {
        if (state.mapType === inventoryMapType) return;
        inventoryMapType = state.mapType;
        const userSettings = storageRepository.load(UserSettings);
        void refreshAccountDecorationInventory(userSettings.apiKey);
    });

    Logger.info(FILENAME, '  ↳ Loading account decoration inventory...');
    await refreshAccountDecorationInventory(userSettings.apiKey);

    eventBus.subscribe('ribbon:settings-requested', async () => {
        const current = storageRepository.load(UserSettings);
        const updated = await settingsDialog.show(current);
        if (updated !== null) {
            storageRepository.save(UserSettings, updated);
            themeManager.apply(updated.theme ?? 'system');
            if (updated.apiKey !== current.apiKey) {
                void refreshAccountDecorationInventory(updated.apiKey);
            }
        }
    });

    Logger.info(FILENAME, '  ↳ Creating ConfirmDialog...'); const confirmDialog = new ConfirmDialog('mapSwitch');
    context.confirmDialog = confirmDialog;

    // Wire confirm:mapSwitch event from FileDropZone to ConfirmDialog
    eventBus.subscribe<{ currentMapName: string; newMapName: string; xmlContent: string; fileName: string }>('confirm:mapSwitch', async (data) => {
        const confirmed = await confirmDialog.show({
            title: 'Switch Map?',
            message: `Switching from "${data.currentMapName}" to "${data.newMapName}" will remove all existing layers. This cannot be undone.`,
            confirmLabel: 'Switch Map',
            cancelLabel: 'Cancel'
        });

        if (confirmed) {
            // Clear all layers and undo history first
            const previousLayerCount = homesteadLayout.getLayerCount();
            homesteadLayout.clearAllLayers();
            homesteadLayout.map = null;
            undoRedoManager.clear();

            // Use the complete layout loading workflow to load the new map
            // (handles GW2 API map loading, tile initialization, zoom reset, etc.)
            if (window.completeLayoutLoadingWorkflow) {
                await window.completeLayoutLoadingWorkflow(data.xmlContent, data.fileName);
                eventBus.publish('map:switched', {
                    previousLayerCount,
                    newMapName: data.newMapName
                });
            }
        }
    });

    // Wire confirm:deleteDecorations event to ConfirmDialog
    eventBus.subscribe<{ decorationIds: string[] }>('confirm:deleteDecorations', async (data) => {
        const { decorationIds } = data;
        const count = decorationIds.length;
        const confirmed = await confirmDialog.show({
            title: `Delete ${count} Decoration${count > 1 ? 's' : ''}?`,
            message: `Are you sure you want to delete ${count === 1 ? 'this decoration' : `these ${count} decorations`}?`,
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel'
        });
        if (confirmed) {
            appService.execute({
                type: 'DeleteDecorationsCommand',
                payload: { decorationIds }
            });
        }
    });

    // Create ToolModeStore for tool mode switching (T097)
    Logger.info(FILENAME, '  ↳ Creating ToolModeStore...');
    const toolModeStore = new ToolModeStore();
    context.toolModeStore = toolModeStore;

    // Mount DockManager to the root container
    const dockManagerRoot = document.getElementById('dock-manager-root');
    if (dockManagerRoot) {
        Logger.info(FILENAME, '  ↳ Creating and mounting DockManager...');
        const panelContentMap: Record<string, HTMLElement> = {};
        const mapContent = document.getElementById('map-container');
        const layersContent = document.getElementById('panel-content-layers');
        const decorationListContent = document.getElementById('panel-content-decoration-list');
        if (mapContent) panelContentMap.map = mapContent;
        if (layersContent) panelContentMap.layers = layersContent;
        if (decorationListContent) panelContentMap.decorationList = decorationListContent;
        const dockManager = new DockManager(dockManagerRoot, layoutStore, panelContentMap, appService, eventBus, appStoreInstance, zoomStoreInstance, undoRedoManager, toolModeStore, selectionStore);
        dockManager.mount();
        context.dockManager = dockManager;
    } else {
        Logger.warn(FILENAME, '⚠️  #dock-manager-root not found — DockManager not mounted');
    }

    // Initialize DecorationListPanel in the decoration-list panel container
    const decorationListContainer = document.getElementById('panel-content-decoration-list');
    if (decorationListContainer) {
        Logger.info(FILENAME, '  ↳ Creating DecorationListPanel...');
        const decorationListPanel = new DecorationListPanel(decorationListContainer, appStoreInstance, selectionStore, eventBus, appService, context.accountDecorationInventory ?? null, infrastructure.getApiAdapter(), () => userSettings.angleUnit);
        context.decorationListPanel = decorationListPanel;
    }

    // Set up event flow: Stores -> Event Bus
    Logger.info(FILENAME, '  ↳ Setting up event bindings...');
    setupEventBindings(context);

    // Set up domain event -> AppStore bindings
    Logger.info(FILENAME, '  ↳ Setting up AppService event bindings...');
    setupAppServiceEventBindings(context);

    // Wire screen-reader announcements for selection changes
    const announcer = document.getElementById('selection-announcer');
    if (announcer) {
        eventBus.subscribe<{ selectedIds?: string[] }>('selection:changed', (data) => {
            const count = data.selectedIds ? data.selectedIds.length : 0;
            if (count === 0) {
                announcer.textContent = 'Selection cleared';
            } else if (count === 1) {
                announcer.textContent = '1 decoration selected';
            } else {
                announcer.textContent = `${count} decorations selected`;
            }
        });
    }

    Logger.info(FILENAME, '✅ Application initialization complete!');
    return context;
}

/**
 * Deferred initialization for AppService
 * Call this after the application has initially loaded stores
 * @param {Object} context - Application context from initializeApplication()
 * @param {AppService} appServiceInstance - Instance of AppService from server/loader
 */
export function deferredInitialize(context: ApplicationContext, appServiceInstance: AppService): void {
    context.appService = appServiceInstance;

    // Connect AppService events to AppStore (if not already done)
    setupAppServiceEventBindings(context);
}

/**
 * Set up bindings between stores and event bus
 * This connects reactive UI updates
 * @param {Object} context - Application context with all services
 * @private
 */
function setupEventBindings(context: ApplicationContext): void {
    Logger.info(FILENAME, '⚡ Setting up event bindings...');
    const { appStore, zoomStore, selectionStore, eventBus } = context;

    // Subscribe to AppStore changes
    Logger.info(FILENAME, '  ↳ Binding AppStore to EventBus (appstate:changed)...');
    appStore.subscribe((state) => {
        Logger.info(FILENAME, '🔄 AppStore state changed, publishing to EventBus');
        eventBus.publish('appstate:changed', state);
    });

    // Subscribe to ZoomStore changes using getEmitter()
    Logger.info(FILENAME, '  ↳ Binding ZoomStore to EventBus (zoom:changed, pan:changed)...');
    const zoomEmitter = zoomStore.getEmitter();
    if (zoomEmitter) {
        zoomEmitter.on('change', (zoomState: Record<string, unknown>) => {
            Logger.info(FILENAME, '🔄 ZoomStore state changed, publishing to EventBus');
            eventBus.publish('zoom:changed', zoomState);
            eventBus.publish('pan:changed', zoomState);
        });
    } else {
        Logger.warn(FILENAME, '⚠️  ZoomStore emitter not available');
    }

    // Subscribe to SelectionStore changes
    Logger.info(FILENAME, '  ↳ Binding SelectionStore to EventBus (selection:changed)...');
    if (selectionStore && selectionStore.on && typeof selectionStore.on === 'function') {
        selectionStore.on('change', (selection: Record<string, unknown>) => {
            Logger.info(FILENAME, '🔄 SelectionStore state changed, publishing to EventBus');
            eventBus.publish('selection:changed', selection);
        });
    } else {
        Logger.warn(FILENAME, '⚠️  SelectionStore.on() not available');
    }

    Logger.info(FILENAME, '✅ Event bindings setup complete');
}

/**
 * Set up bindings between AppService domain events and UI layer updates
 * Called after AppService is initialized
 * @param {Object} context - Application context with all services
 * @private
 */
function setupAppServiceEventBindings(context: ApplicationContext): void {
    Logger.info(FILENAME, '⚡ Setting up AppService event bindings...');
    const { appService, appStore, eventBus } = context;

    if (!appService) {
        Logger.warn(FILENAME, '⚠️  AppService not yet initialized for event bindings');
        return;
    }

    appService.subscribe<{ layout: HomesteadLayout }>('LayoutLoadedEvent', (event) => {
        Logger.info('Event Flow', 'LayoutLoadedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('LOAD_LAYOUT', event.layout);
        eventBus.publish('layout:loaded', event);
    });

    appService.subscribe<{ layer: Layer }>('LayerCreatedEvent', (event) => {
        Logger.info('Event Flow', 'LayerCreatedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('CREATE_LAYER', event.layer);
        eventBus.publish('layer:created', event);
    });

    appService.subscribe<{ layerId: string }>('LayerDeletedEvent', (event) => {
        Logger.info('Event Flow', 'LayerDeletedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('DELETE_LAYER', event.layerId);
        eventBus.publish('layer:deleted', event);
    });

    appService.subscribe<{ layerId: string; newName: string }>('LayerRenamedEvent', (event) => {
        Logger.info('Event Flow', 'LayerRenamedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('RENAME_LAYER', {
            layerId: event.layerId,
            newName: event.newName
        });
        eventBus.publish('layer:renamed', event);
    });

    appService.subscribe<{ layerId: string; decoration: Decoration }>('DecorationAddedEvent', (event) => {
        Logger.info('Event Flow', 'DecorationAddedEvent → AppStore.dispatch + EventBus.publish');
        // The layout and AppStore share the same layer instances; handlers have already added it.
        appStore.dispatch('SET_DIRTY', true);
        eventBus.publish('decoration:added', event);
    });

    appService.subscribe<{ layerId: string; decorationId: string }>('DecorationDeletedEvent', (event) => {
        Logger.info('Event Flow', 'DecorationDeletedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('DELETE_DECORATION', {
            layerId: event.layerId,
            decorationId: event.decorationId
        });
        eventBus.publish('decoration:deleted', event);
    });

    appService.subscribe<{ layerId: string }>('LayerSelectedEvent', (event) => {
        Logger.info('Event Flow', 'LayerSelectedEvent → SelectionStore.setActiveLayer + EventBus.publish');
        context.selectionStore.setActiveLayer(event.layerId);
        eventBus.publish('layer:selected', event);
    });

    appService.subscribe<{ layerId: string; decoration: Decoration }>('DecorationUpdatedEvent', (event) => {
        Logger.info('Event Flow', 'DecorationUpdatedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('UPDATE_DECORATION', {
            layerId: event.layerId,
            decoration: event.decoration
        });
        eventBus.publish('decoration:updated', event);
    });

    appService.subscribe<{ layerId: string; isVisible: boolean }>('LayerVisibilityToggledEvent', (event) => {
        Logger.info('Event Flow', 'LayerVisibilityToggledEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('TOGGLE_LAYER_VISIBILITY', {
            layerId: event.layerId,
            isVisible: event.isVisible
        });
        eventBus.publish('layer:visibility:toggled', event);
    });

    appService.subscribe<{ layerId: string; color: string }>('LayerColorChangedEvent', (event) => {
        Logger.info('Event Flow', 'LayerColorChangedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('SET_LAYER_COLOR', {
            layerId: event.layerId,
            color: event.color
        });
        eventBus.publish('layer:color:changed', event);
    });

    appService.subscribe<{ decorationIds: string[]; targetLayerId: string; sourceMapping: Record<string, string> }>('DecorationsMovedEvent', (event) => {
        Logger.info('Event Flow', 'DecorationsMovedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('MOVE_DECORATIONS', {
            decorationIds: event.decorationIds,
            targetLayerId: event.targetLayerId,
            sourceMapping: event.sourceMapping
        });
        eventBus.publish('decorations:moved', event);
    });

    appService.subscribe<{ decorationIds: string[]; sourceMapping: Record<string, string> }>('DecorationsDeletedEvent', (event) => {
        Logger.info('Event Flow', 'DecorationsDeletedEvent → AppStore.dispatch + EventBus.publish');
        appStore.dispatch('DELETE_DECORATIONS', {
            decorationIds: event.decorationIds,
            sourceMapping: event.sourceMapping
        });
        eventBus.publish('decorations:deleted', event);
    });

    appService.subscribe<{ newZoom: number }>('ZoomChangedEvent', (event) => {
        Logger.info('Event Flow', 'ZoomChangedEvent → ZoomStore.setZoom + EventBus.publish');
        const currentZoom = context.zoomStore.transform.scaleX;
        context.zoomStore.zoom(event.newZoom / currentZoom);
        eventBus.publish('zoom:changed', event);
    });

    appService.subscribe<{ newPan: { x: number; y: number } }>('PanChangedEvent', (event) => {
        Logger.info('Event Flow', 'PanChangedEvent → ZoomStore.setPan + EventBus.publish');
        context.zoomStore.pan(event.newPan.x, event.newPan.y);
        eventBus.publish('pan:changed', event);
    });
}

/**
 * Create a command and execute it through AppService
 * Helper function for executing commands
 * @param {Object} context - Application context
 * @param {string} commandName - Name of the command class
 * @param {Object} commandData - Command data/payload
 * @returns {*} Result from command execution
 */
export function executeCommand(context: ApplicationContext, commandName: string, commandData: Record<string, unknown>): unknown {
    const { appService } = context;

    if (!appService) {
        throw new Error('AppService not initialized. Call deferredInitialize() first.');
    }

    try {
        // Dynamically create command instance from provided data
        // Command classes are loaded on-demand
        // This expects a requireCommand() function to be available in browser context
        if (typeof window !== 'undefined' && window.requireCommand) {
            const CommandClass = window.requireCommand(commandName);
            const command = new CommandClass(commandData);
            return appService.executeCommand(command);
        } else {
            throw new Error('Command loader not available. Use server-side command execution.');
        }
    } catch (error) {
        Logger.error(FILENAME, `Error executing command ${commandName}:`, error);
        throw error;
    }
}

/**
 * Create a query and execute it through AppService
 * Helper function for executing queries
 * @param {Object} context - Application context
 * @param {string} queryName - Name of the query class
 * @param {Object} queryData - Query data/payload
 * @returns {*} Result from query execution
 */
export function executeQuery(context: ApplicationContext, queryName: string, queryData: Record<string, unknown>): unknown {
    const { appService } = context;

    if (!appService) {
        throw new Error('AppService not initialized. Call deferredInitialize() first.');
    }

    try {
        // Dynamically create query instance from provided data
        // Query classes are loaded on-demand
        // This expects a requireQuery() function to be available in browser context
        if (typeof window !== 'undefined' && window.requireQuery) {
            const QueryClass = window.requireQuery(queryName);
            const query = new QueryClass(queryData);
            return appService.executeQuery(query);
        } else {
            throw new Error('Query loader not available. Use server-side query execution.');
        }
    } catch (error) {
        Logger.error(FILENAME, `Error executing query ${queryName}:`, error);
        throw error;
    }
}

export default initializeApplication;
