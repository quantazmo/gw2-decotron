/**
 * MapViewer Component
 * Encapsulates SVG map element and rendering
 * Subscribes to ZoomStore changes
 * Renders: tiles, boundary, all layers' circles
 */

import * as renderHelpers from '../renderHelpers.js';
import * as domHelpers from '../domHelpers.js';
import { SelectionRectangle } from './SelectionRectangle.js';
import { SelectionLasso } from './SelectionLasso.js';
import type { GW2Map } from '../../domain/GW2Map.js';
import type { Layer } from '../../domain/Layer.js';
import type { Decoration } from '../../domain/Decoration.js';
import { MapType } from '../../domain/MapType.js';
import { projectToPerpendicularBisector } from '../../domain/ArcPatternService.js';
import { DecorationDisplayMode } from '../../domain/storage/UserSettings.js';
import { Logger } from '../../application/Logger.js';

declare global {
    interface Window {
        xZoom?: (value: number) => number;
        yZoom?: (value: number) => number;
    }
}

interface MapViewerState {
    map: GW2Map | null;
    layers: MapViewerLayer[];
    mapType?: MapType | null;
}

interface ZoomStoreLike {
    onChange?: (listener: (data: unknown) => void) => unknown;
    getXZoom?: () => LinearScaleLike | null;
    getYZoom?: () => LinearScaleLike | null;
    getXZoomBase?: () => LinearScaleLike | null;
    getYZoomBase?: () => LinearScaleLike | null;
    getTransform?: () => { scaleX: number; scaleY: number; translateX: number; translateY: number };
}

interface LinearScaleLike {
    (value: number): number;
    domain: () => number[];
    range: () => number[];
}

type MovePosition = { x: number; y: number; z: number };
type MoveRecord = { layerId: string; decoration: Decoration; position: MovePosition; rotation: number };
type MoveEventBusLike = { publish(eventType: string, data: unknown): void };
type ArcPatternCenter = { x: number; y: number; z: number };
type ExtendPatternArcCenter = {
    position: ArcPatternCenter;
    eventName: string;
    finishEventName: string;
    chord: { start: PatternGuidePoint; end: PatternGuidePoint };
};

interface AppStoreLike {
    subscribe?: (listener: (state: MapViewerState) => void) => unknown;
    getState: () => MapViewerState;
}

interface SelectionStoreLike {
    subscribe?: (listener: () => void) => unknown;
    isSelected: (id: string) => boolean;
    selectDecoration: (id: string) => void;
    toggleDecoration: (id: string) => void;
    clearSelection: () => void;
    getSelectedIds: () => string[];
    removeFromSelection: (ids: string[]) => void;
    addToSelection: (ids: string[]) => void;
    selectAll: (ids: string[]) => void;
}

interface ToolModeStoreLike {
    getMode: () => string;
    setMode?: (mode: 'pan') => void;
    subscribe: (listener: (mode: string) => void) => unknown;
}

interface AppServiceLike {
    execute: (command: { type: string; payload: unknown }) => Promise<unknown>;
}

interface DecorationIconApi {
    getHomesteadDecorations: (ids: number[], lang?: string) => Promise<Array<{ id: number; icon?: string }> | null>;
    getGuildUpgrades: (ids: number[]) => Promise<Array<{ id: number; icon?: string }> | null>;
}

interface ContextMenuLike {
    show: (x: number, y: number, items: Array<{ label: string; action?: () => void; submenu?: Array<{ label: string; action: () => void }> }>) => void;
}

interface MapViewerDecoration {
    uid: string;
    id?: number | string;
    name?: string;
    color?: string;
    position: { x: number; y: number };
}

type ExtendPatternPreviewDecoration = {
    uid: string;
    name: string;
    color?: string;
    position: { x: number; y: number };
    sourceDecorationId?: string;
};
type PatternGuidePoint = { x: number; y: number };

interface MapViewerLayer {
    id: string;
    name: string;
    isVisible: boolean;
    color?: string;
    decorations?: Map<string, Decoration> | Decoration[];
    getAllDecorations?: () => Decoration[];
}

const NEW_LAYER_TARGET_ID = '__new__';
const DECORATION_ICON_SIZE = 24;
const DECORATION_ICON_FRAME_PADDING = 3;
const DECORATION_ICON_DISPLAY_SIZE = DECORATION_ICON_SIZE + DECORATION_ICON_FRAME_PADDING * 2;

function getRasterTileOverdraw(): number {
    const pixelRatio = typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    return 1 / pixelRatio;
}

class MapViewer {
    private svgElement: SVGSVGElement;
    private zoomStore: ZoomStoreLike;
    private appStore: AppStoreLike;
    private selectionStore: SelectionStoreLike | null;
    private appService: AppServiceLike | null;
    private tileGroup!: SVGGElement;
    private rasterTileLayer: HTMLDivElement | null = null;
    private boundaryGroup!: SVGGElement;
    private layersGroup!: SVGGElement;
    private decorationsGroup!: SVGGElement;
    private currentMap: GW2Map | null;
    private currentLayers: MapViewerLayer[];
    private _decorationDisplayMode: DecorationDisplayMode = 'small';
    private _decorationIconApi: DecorationIconApi | null;
    private _decorationIcons = new Map<number, string>();
    private _requestedDecorationIds = new Set<number>();
    private _decorationClipPathId = 0;
    private _iconCatalog: MapType | null = null;
    private _lastRenderedMapId: number | null;
    private decorationCircles: Map<string, SVGCircleElement>;
    private decorationImages = new Map<string, SVGImageElement>();
    private _contextMenu: ContextMenuLike | null;
    private _toolModeStore: ToolModeStoreLike | null;
    private _selectionRect: SelectionRectangle | null;
    private _selectionLasso: SelectionLasso | null = null;
    private _containerGroup: SVGGElement | null;
    private _selectionIndicator: HTMLDivElement | null = null;
    private _selectionShortcutHint: HTMLDivElement | null = null;
    private _indicatorMouseX = 0;
    private _indicatorMouseY = 0;
    private _indicatorCtrl = false;
    private _indicatorShift = false;
    private _moveSelectedIds: Set<string> | null = null;
    private _moveOriginals = new Map<string, MoveRecord>();
    private _moveStartPosition: MovePosition | null = null;
    private _moveCurrentPosition: MovePosition | null = null;
    private _moveAsCopy = false;
    private _moveSelectedPreviewGroup!: SVGGElement;
    private _moveSelectedPreviewCircles = new Map<string, SVGCircleElement>();
    private _moveSelectedCenterMarker: SVGCircleElement | null = null;
    private _moveCopyTargetLayerId: string | null = null;
    private _extendPatternPreviewGroup!: SVGGElement;
    private _extendPatternPreviews: ExtendPatternPreviewDecoration[] = [];
    private _extendPatternGuidePoints: PatternGuidePoint[] = [];
    private _extendPatternHiddenSourceId: string | null = null;
    private _extendPatternArcCenter: ExtendPatternArcCenter | null = null;
    private _eventBus: MoveEventBusLike | null = null;

    constructor(svgElement: SVGSVGElement, zoomStore: ZoomStoreLike, appStore: AppStoreLike, selectionStore: SelectionStoreLike | null, decorationIconApi: DecorationIconApi | null = null) {
        this.svgElement = svgElement;
        this.zoomStore = zoomStore;
        this.appStore = appStore;
        this.selectionStore = selectionStore || null;
        this.appService = null;
        this._decorationIconApi = decorationIconApi;

        // Cache rendered data to avoid recreating on zoom
        this.currentMap = null;
        this.currentLayers = [];

        // Track the last rendered map id to skip unnecessary tile re-renders
        this._lastRenderedMapId = null;

        // Cache decoration circles for fast updates during zoom
        this.decorationCircles = new Map(); // Map<decorationId, SVGCircleElement>

        /** @type {ContextMenu|null} Shared context menu instance */
        this._contextMenu = null;

        /** @type {import('../stores/ToolModeStore.js').ToolModeStore|null} */
        this._toolModeStore = null;

        /** @type {SelectionRectangle|null} */
        this._selectionRect = null;

        /** @type {SVGGElement|null} The top-level container group (has the margin translate transform) */
        this._containerGroup = null;

        this.initialize();
        this.subscribeToChanges();
    }

    /**
     * Initialize SVG structure
     */
    initialize(): void {
        // Create viewBox and ensure SVG is set up properly
        this.svgElement.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        this.svgElement.style.position = 'relative';
        this.svgElement.style.zIndex = '2';

        // Find the existing transformed group (created by legacy code) or select first group
        // This ensures MapViewer uses the same coordinate space as legacy rendering
        let containerGroup = this.svgElement.querySelector('g');

        // If no group exists, create a main container group
        if (!containerGroup) {
            containerGroup = renderHelpers.createGroup({ className: 'map-container' });
            this.svgElement.appendChild(containerGroup);
        }

        // Store reference so coordinate correction can be applied during rectangle selection
        this._containerGroup = containerGroup;

        // Create groups for organized rendering inside the container group
        this.tileGroup = renderHelpers.createGroup({ className: 'tiles' });
        this.boundaryGroup = renderHelpers.createGroup({ className: 'boundary' });
        this.layersGroup = renderHelpers.createGroup({ className: 'layers' });
        this.decorationsGroup = renderHelpers.createGroup({ className: 'decorations' });
        this._moveSelectedPreviewGroup = renderHelpers.createGroup({ className: 'move-selected-previews' });
        this._extendPatternPreviewGroup = renderHelpers.createGroup({ className: 'extend-pattern-previews' });

        // Raster tiles live in an HTML/CSS tile pane so Leaflet-style shared transforms
        // prevent each tile from being independently rasterized at zoomed boundaries.
        const chartContainer = this.svgElement.parentElement;
        if (chartContainer) {
            this.rasterTileLayer = chartContainer.querySelector<HTMLDivElement>('.raster-tile-layer');
            if (!this.rasterTileLayer) {
                this.rasterTileLayer = document.createElement('div');
                this.rasterTileLayer.className = 'raster-tile-layer';
                this.rasterTileLayer.style.position = 'absolute';
                this.rasterTileLayer.style.left = '10px';
                this.rasterTileLayer.style.top = '10px';
                this.rasterTileLayer.style.width = '0';
                this.rasterTileLayer.style.height = '0';
                this.rasterTileLayer.style.pointerEvents = 'none';
                this.rasterTileLayer.style.transformOrigin = '0 0';
                this.rasterTileLayer.style.zIndex = '1';
                chartContainer.insertBefore(this.rasterTileLayer, this.svgElement);
            }
        }

        // Append to the container group instead of directly to SVG
        containerGroup.appendChild(this.tileGroup);
        containerGroup.appendChild(this.boundaryGroup);
        containerGroup.appendChild(this.layersGroup);
        containerGroup.appendChild(this.decorationsGroup);
        containerGroup.appendChild(this._moveSelectedPreviewGroup);
        containerGroup.appendChild(this._extendPatternPreviewGroup);

        // Bind click handlers for decoration selection
        this._bindSelectionHandlers();
        // Bind pointer handlers for rectangle selection (select mode)
        this._bindRectangleSelectHandlers();
    }

    /**
     * Subscribe to store changes
     */
    subscribeToChanges(): void {
        // Listen to zoom/pan changes
        if (this.zoomStore && this.zoomStore.onChange) {
            this.zoomStore.onChange((data) => {
                this.updateTransform(data);
            });
        }

        // Listen to app state changes
        if (this.appStore && this.appStore.subscribe) {
            this.appStore.subscribe((state) => {
                this.render(state);
            });
        }

        // Listen to selection changes to update highlights
        if (this.selectionStore && this.selectionStore.subscribe) {
            this.selectionStore.subscribe(() => {
                this._updateSelectionHighlights();
            });
        }
    }

    /**
     * Update SVG transform for zoom and pan
     * @param {Object} transform - Transform with sx, sy, tx, ty
     */
    updateTransform(_transform: unknown): void {
        // Update positions of existing elements instead of recreating them
        // The xZoom/yZoom functions are updated globally before this is called
        if (this.currentMap) {
            this.updateTilePositions(this.currentMap);
            this.updateBoundaryPosition(this.currentMap);
            this.updateDecorationPositions(this.currentLayers);
            this._renderMoveSelectedPreview();
            this._renderExtendPatternPreview();
        }
    }

    /**
     * Render the entire map based on app state
     * @param {Object} state - App state
     */
    render(state: MapViewerState): void {
        if (!state.map) {
            this.clear();
            return;
        }

        // Cache state for zoom updates
        this.currentMap = state.map;
        this.currentLayers = state.layers || [];
        if (state.mapType && state.mapType !== this._iconCatalog) {
            this._iconCatalog = state.mapType;
            this._decorationIcons.clear();
            this._requestedDecorationIds.clear();
        }

        // Only re-render tiles and boundary when the map itself changes.
        // Layer operations (add, visibility toggle) must not recreate tile
        // <image> elements because doing so causes the browser to reload the
        // tile images, producing a visible flicker.
        if (state.map.id !== this._lastRenderedMapId) {
            this.renderMap(state.map);
            this.renderBoundary(state.map);
            this._lastRenderedMapId = state.map.id;
        }

        this.renderLayers(state.layers);
        this.updateDecorationPositions(this.currentLayers);
        this._renderMoveSelectedPreview();
        this._renderExtendPatternPreview();
    }

    private renderRasterTilePane(map: GW2Map): void {
        if (!this.rasterTileLayer) return;

        map.tiles.forEach(tile => {
            if (!tile.mapCoords || tile.tileSize === undefined || !tile.url) return;

            const tileWidth = tile.tileSizeX ?? tile.tileSize;
            const tileHeight = tile.tileSizeY ?? tile.tileSize;

            const image = document.createElement('img');
            image.src = tile.url;
            image.draggable = false;
            image.className = 'raster-tile';
            image.style.position = 'absolute';
            image.dataset.mapX = String(tile.mapCoords.x);
            image.dataset.mapY = String(tile.mapCoords.y);
            image.dataset.mapWidth = String(tileWidth);
            image.dataset.mapHeight = String(tileHeight);
            image.style.maxWidth = 'none';
            image.style.maxHeight = 'none';
            image.style.userSelect = 'none';
            this.rasterTileLayer?.appendChild(image);
        });
    }

    private updateRasterTilePositions(): void {
        if (!this.rasterTileLayer) return;

        const xZoom = window.xZoom;
        const yZoom = window.yZoom;
        if (typeof xZoom !== 'function' || typeof yZoom !== 'function') return;

        const overdraw = getRasterTileOverdraw() / 2;
        this.rasterTileLayer.querySelectorAll<HTMLImageElement>('.raster-tile[data-map-x]').forEach(image => {
            const mapX = Number(image.dataset.mapX);
            const mapY = Number(image.dataset.mapY);
            const mapWidth = Number(image.dataset.mapWidth);
            const mapHeight = Number(image.dataset.mapHeight);
            const left = xZoom(mapX);
            const right = xZoom(mapX + mapWidth);
            const top = yZoom(mapY + mapHeight);
            const bottom = yZoom(mapY);

            image.style.left = `${Math.min(left, right) - overdraw}px`;
            image.style.top = `${Math.min(top, bottom) - overdraw}px`;
            image.style.width = `${Math.abs(right - left) + overdraw * 2}px`;
            image.style.height = `${Math.abs(bottom - top) + overdraw * 2}px`;
        });
    }

    /**
     * Render map tiles
     * @param {GW2Map} map - The map to render
     */
    renderMap(map: GW2Map): void {
        domHelpers.empty(this.tileGroup);
        if (this.rasterTileLayer) {
            domHelpers.empty(this.rasterTileLayer);
        }

        if (!map.tiles || !Array.isArray(map.tiles)) {
            return;
        }

        if (this.rasterTileLayer) {
            this.rasterTileLayer.style.opacity = map.id === 0 ? '0.5' : '1';
        }

        // Use global xZoom/yZoom functions for coordinate transformation
        const xZoom = window.xZoom;
        const yZoom = window.yZoom;
        if (typeof xZoom !== 'function' || typeof yZoom !== 'function') {
            Logger.error(this, 'xZoom/yZoom functions not available');
            return;
        }

        this.renderRasterTilePane(map);
        this.updateRasterTilePositions();
    }

    /**
     * Render map boundary
     * @param {GW2Map} map - The map to render
     */
    renderBoundary(map: GW2Map): void {
        domHelpers.empty(this.boundaryGroup);

        // Handle both map.boundary (array) and map.boundary.points (nested)
        const boundaryPoints = map.boundary?.points ?? [];

        if (!boundaryPoints || !Array.isArray(boundaryPoints) || boundaryPoints.length === 0) {
            return;
        }

        // Use global xZoom/yZoom functions for coordinate transformation
        const xZoom = window.xZoom;
        const yZoom = window.yZoom;
        if (!xZoom || !yZoom) {
            Logger.error(this, 'xZoom/yZoom functions not available');
            return;
        }

        // Convert world coordinates to screen coordinates as [x, y] tuples
        const transformedPoints: Array<[number, number]> = boundaryPoints.map(point => [
            xZoom(point.x),
            yZoom(point.y)
        ]);

        const polygon = renderHelpers.createPolygon(
            transformedPoints,
            {
                fill: 'transparent',
                opacity: 0.25,
                stroke: 'white',
                strokeWidth: 2,
                className: 'boundary'
            }
        );

        this.boundaryGroup.appendChild(polygon);
    }

    /**
     * Render all layers and their decorations
     * @param {Layer[]} layers - Array of layers to render
     */
    renderLayers(layers: MapViewerLayer[]): void {
        domHelpers.empty(this.layersGroup);
        domHelpers.empty(this.decorationsGroup);

        // Clear decoration circle cache
        this.decorationCircles.clear();
        this.decorationImages.clear();

        if (!Array.isArray(layers)) {
            return;
        }

        this._requestDecorationIcons(layers);

        layers.forEach((layer, index) => {
            // Skip rendering hidden layers completely
            if (!layer.isVisible) {
                return;
            }

            const layerGroup = renderHelpers.createGroup({
                className: `layer layer-${layer.id}`,
                id: `layer-${layer.id}`
            });

            layerGroup.setAttribute('data-layer-id', String(layer.id));

            // Get decorations - handle both Map (domain object) and Array (DTO/plain object)
            let decorations: Decoration[] = [];
            if (layer.getAllDecorations && typeof layer.getAllDecorations === 'function') {
                // Layer domain object with getAllDecorations method
                decorations = layer.getAllDecorations();
            } else if (layer.decorations && Array.isArray(layer.decorations)) {
                // Plain object with decorations array
                decorations = layer.decorations;
            } else if (layer.decorations instanceof Map) {
                // Layer with Map of decorations
                decorations = Array.from(layer.decorations.values());
            }

            decorations.forEach(decoration => {
                if (decoration && decoration.position) {
                    const circle = this.createDecorationElement(decoration, layer.color);
                    if (circle) {
                        const iconUrl = this._decorationDisplayMode === 'icon'
                            ? this._decorationIcons.get(Number(decoration.id))
                            : undefined;
                        if (iconUrl) {
                            const image = this._createDecorationImage(decoration, iconUrl, layerGroup);
                            layerGroup.appendChild(image);
                            this.decorationImages.set(decoration.uid, image);
                        }
                        // Cache the circle for fast zoom updates
                        this.decorationCircles.set(decoration.uid, circle);
                        layerGroup.appendChild(circle);
                    }
                }
            });

            this.decorationsGroup.appendChild(layerGroup);
        });
    }

    /**
    * Create a decoration mark while preserving its circle hit target.
     * @param {Decoration} decoration - The decoration to render
     * @param {string} [layerColor] - The layer color to use for the fill
     * @returns {SVGCircleElement}
     */
    createDecorationElement(decoration: MapViewerDecoration, layerColor?: string): SVGCircleElement | null {
        // Ensure decoration has valid position
        if (!decoration || !decoration.position || typeof decoration.position.x !== 'number' || typeof decoration.position.y !== 'number') {
            Logger.warn(this, 'Invalid decoration position:', decoration);
            return null;
        }

        // Use global xZoom/yZoom functions for coordinate transformation
        if (typeof window.xZoom !== 'function' || typeof window.yZoom !== 'function') {
            Logger.error(this, 'xZoom/yZoom functions not available');
            return null;
        }

        // Convert world coordinates to screen coordinates
        const screenX = window.xZoom(decoration.position.x);
        const screenY = window.yZoom(decoration.position.y);

        const iconUrl = this._decorationDisplayMode === 'icon'
            ? this._decorationIcons.get(Number(decoration.id))
            : undefined;
        const isIcon = Boolean(iconUrl);
        const radius = isIcon
            ? DECORATION_ICON_DISPLAY_SIZE / 2
            : this._decorationDisplayMode === 'large' ? 10 : 5;
        const fill = isIcon ? 'transparent' : layerColor || decoration.color || '#00d4ff';
        const stroke = isIcon ? layerColor || decoration.color || '#00d4ff' : '#000000';
        const circle = renderHelpers.createCircle(
            screenX,
            screenY,
            radius,
            {
                fill,
                stroke,
                strokeWidth: isIcon ? 2 : 1,
                className: `decoration decoration-point decoration-${decoration.uid}`,
                opacity: isIcon ? 1 : 0.7
            }
        );
        circle.setAttribute('r', String(radius));
        circle.setAttribute('fill', fill);
        circle.setAttribute('stroke', stroke);
        circle.setAttribute('stroke-width', isIcon ? '2' : '1');
        circle.setAttribute('opacity', isIcon ? '1' : '0.7');

        circle.setAttribute('data-decoration-id', decoration.uid);
        circle.setAttribute('title', decoration.name || 'Decoration');

        // Apply selection highlight if already selected
        if (this.selectionStore && this.selectionStore.isSelected(decoration.uid)) {
            circle.classList.add('selected-decoration');
        }

        return circle;
    }

    _createDecorationImage(decoration: MapViewerDecoration, iconUrl: string, parent: SVGGElement): SVGImageElement {
        const image = document.createElementNS('http://www.w3.org/2000/svg', 'image');
        const x = window.xZoom!(decoration.position.x);
        const y = window.yZoom!(decoration.position.y);
        const clipPathId = `decoration-icon-clip-${++this._decorationClipPathId}`;
        const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        const clipPath = document.createElementNS('http://www.w3.org/2000/svg', 'clipPath');
        const clipCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        clipPath.setAttribute('id', clipPathId);
        clipPath.setAttribute('clipPathUnits', 'objectBoundingBox');
        clipCircle.setAttribute('cx', '0.5');
        clipCircle.setAttribute('cy', '0.5');
        clipCircle.setAttribute('r', '0.5');
        clipPath.appendChild(clipCircle);
        defs.appendChild(clipPath);
        parent.appendChild(defs);
        image.setAttribute('href', iconUrl);
        image.setAttribute('x', String(x - DECORATION_ICON_DISPLAY_SIZE / 2));
        image.setAttribute('y', String(y - DECORATION_ICON_DISPLAY_SIZE / 2));
        image.setAttribute('width', String(DECORATION_ICON_DISPLAY_SIZE));
        image.setAttribute('height', String(DECORATION_ICON_DISPLAY_SIZE));
        image.setAttribute('clip-path', `url(#${clipPathId})`);
        image.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        image.setAttribute('pointer-events', 'none');
        image.setAttribute('class', `decoration-icon decoration-${decoration.uid}`);
        return image;
    }

    _requestDecorationIcons(layers: MapViewerLayer[]): void {
        if (this._decorationDisplayMode !== 'icon' || !this._decorationIconApi) return;
        const catalog = this._iconCatalog ?? MapType.Homestead;
        const ids = [...new Set(layers
            .filter(layer => layer.isVisible)
            .flatMap(layer => this._getLayerDecorations(layer))
            .map(decoration => Number(decoration.id))
            .filter(id => Number.isSafeInteger(id) && !this._requestedDecorationIds.has(id)))];
        if (ids.length === 0) return;

        ids.forEach(id => this._requestedDecorationIds.add(id));
        const loadIcons = catalog === MapType.GuildHall
            ? this._decorationIconApi.getGuildUpgrades(ids)
            : this._decorationIconApi.getHomesteadDecorations(ids, 'en');
        void loadIcons.then(results => {
            if (catalog !== (this._iconCatalog ?? MapType.Homestead)) return;
            for (const decoration of results ?? []) {
                if (decoration.icon) this._decorationIcons.set(decoration.id, decoration.icon);
            }
            if (this._decorationDisplayMode === 'icon') this.renderLayers(this.currentLayers);
        }).catch(() => {
            if (catalog === (this._iconCatalog ?? MapType.Homestead)) {
                ids.forEach(id => this._requestedDecorationIds.delete(id));
            }
        });
    }

    setDecorationDisplayMode(mode: 'small' | 'large' | 'icon'): void {
        if (mode !== 'small' && mode !== 'large' && mode !== 'icon') return;
        if (this._decorationDisplayMode === mode) return;
        this._decorationDisplayMode = mode;
        this.renderLayers(this.currentLayers);
        this.updateDecorationPositions(this.currentLayers);
    }

    /**
     * Update tile positions without recreating them (for zoom/pan)
     * @param {GW2Map} map - The map with tile data
     */
    updateTilePositions(map: GW2Map): void {
        this.updateRasterTilePositions();
    }

    /**
     * Update boundary position without recreating it (for zoom/pan)
     * @param {GW2Map} map - The map with boundary data
     */
    updateBoundaryPosition(map: GW2Map): void {
        const boundaryPoints = map.boundary?.points ?? [];

        if (!boundaryPoints || !Array.isArray(boundaryPoints) || boundaryPoints.length === 0) {
            return;
        }

        const xZoom = window.xZoom;
        const yZoom = window.yZoom;
        if (!xZoom || !yZoom) return;

        const polygon = this.boundaryGroup.querySelector('polygon');
        if (polygon) {
            const pointsString = boundaryPoints.map(point =>
                `${xZoom(point.x)},${yZoom(point.y)}`
            ).join(' ');

            polygon.setAttribute('points', pointsString);
        }
    }

    /**
     * Update decoration positions without recreating them (for zoom/pan)
     * @param {Layer[]} layers - Array of layers with decorations
     */
    updateDecorationPositions(layers: MapViewerLayer[]): void {
        if (!Array.isArray(layers)) {
            return;
        }

        const xZoom = window.xZoom;
        const yZoom = window.yZoom;
        if (!xZoom || !yZoom) return;

        layers.forEach(layer => {
            if (!layer.isVisible) {
                return;
            }

            let decorations: Decoration[] = [];
            if (layer.getAllDecorations && typeof layer.getAllDecorations === 'function') {
                decorations = layer.getAllDecorations();
            } else if (layer.decorations && Array.isArray(layer.decorations)) {
                decorations = layer.decorations;
            } else if (layer.decorations instanceof Map) {
                decorations = Array.from(layer.decorations.values());
            }

            decorations.forEach(decoration => {
                if (decoration && decoration.position) {
                    // Use cached circle reference instead of querySelector
                    const circle = this.decorationCircles.get(decoration.uid);
                    if (circle) {
                        const screenX = xZoom(decoration.position.x);
                        const screenY = yZoom(decoration.position.y);
                        circle.setAttribute('cx', String(screenX));
                        circle.setAttribute('cy', String(screenY));
                        const image = this.decorationImages.get(decoration.uid);
                        if (image) {
                            image.setAttribute('x', String(screenX - DECORATION_ICON_DISPLAY_SIZE / 2));
                            image.setAttribute('y', String(screenY - DECORATION_ICON_DISPLAY_SIZE / 2));
                        }
                    }
                }
            });
        });
    }

    /**
     * Clear all rendered content
     */
    clear(): void {
        this._restoreExtendPatternSource();
        domHelpers.empty(this.tileGroup);
        if (this.rasterTileLayer) domHelpers.empty(this.rasterTileLayer);
        domHelpers.empty(this.boundaryGroup);
        domHelpers.empty(this.layersGroup);
        domHelpers.empty(this.decorationsGroup);
        domHelpers.empty(this._moveSelectedPreviewGroup);
        domHelpers.empty(this._extendPatternPreviewGroup);
        this._moveSelectedPreviewCircles.clear();
        this._moveSelectedCenterMarker = null;
        this._extendPatternPreviews = [];
        this.decorationImages.clear();

        // Clear caches
        this.currentMap = null;
        this.currentLayers = [];
        this._lastRenderedMapId = null;
        this.decorationCircles.clear();
    }

    /**
     * Set viewport dimensions
     * @param {number} width - Viewport width
     * @param {number} height - Viewport height
     */
    setViewport(width: number, height: number): void {
        this.svgElement.setAttribute('width', String(width));
        this.svgElement.setAttribute('height', String(height));
        this.svgElement.setAttribute('viewBox', `0 0 ${width} ${height}`);
    }

    /**
     * Get screen coordinates from SVG click event
     * @param {MouseEvent} event - The mouse event
     * @returns {Object} {x, y} screen coordinates
     */
    getClickCoordinates(event: MouseEvent): { x: number; y: number } {
        const svg = this.svgElement;
        const rect = svg.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;

        return { x, y };
    }

    /**
     * Bind click handlers on the SVG for decoration selection.
     * Click on decoration → select; Ctrl+Click → toggle; click empty → clear.
     * Hidden-layer decorations are not selectable.
     * In 'select' mode, single clicks on decorations still select; empty-area
     * selection is handled by _bindRectangleSelectHandlers.
     * @private
     */
    _bindSelectionHandlers(): void {
        // Track whether a drag (pan) occurred between mousedown and click so that
        // releasing the mouse after panning does not clear the selection.
        let panDragOccurred = false;
        let mouseIsDown = false;

        this.svgElement.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            panDragOccurred = false;
            mouseIsDown = true;
        });

        document.addEventListener('mousemove', (e) => {
            if (mouseIsDown && e.buttons === 1) {
                panDragOccurred = true;
            }
        });

        document.addEventListener('mouseup', () => {
            mouseIsDown = false;
        });

        this.svgElement.addEventListener('click', (e) => {
            const selectionStore = this.selectionStore;
            if (!selectionStore) return;
            if (this._moveSelectedIds) return;

            // In 'select' mode, empty-area clicks are handled by the rectangle
            // pointer handler (the click fires after a zero-distance drag, so we
            // skip the clearSelection here to avoid wiping the just-finished rect).
            const mode = this._toolModeStore ? this._toolModeStore.getMode() : 'pan';

            // Walk from event target up to find a decoration circle
            const target = e.target instanceof Element ? e.target : null;
            const circle = target?.closest('[data-decoration-id]') ?? null;

            if (circle) {
                const decorationId = circle.getAttribute('data-decoration-id');
                if (!decorationId) return;
                // Check that the decoration belongs to a visible layer
                const layerGroup = circle.closest('[data-layer-id]');
                if (layerGroup) {
                    const layerId = layerGroup.getAttribute('data-layer-id');
                    const layer = this.currentLayers.find(l => l.id === layerId);
                    if (layer && !layer.isVisible) {
                        return; // Hidden layer — not selectable
                    }
                }

                if (e.ctrlKey || e.metaKey) {
                    selectionStore.toggleDecoration(decorationId);
                } else {
                    selectionStore.selectDecoration(decorationId);
                }
            } else if (mode === 'pan') {
                // In pan mode only: clicking empty area clears selection,
                // but only if the mouse was not dragged (panned) beforehand.
                if (!panDragOccurred) {
                    selectionStore.clearSelection();
                }
                panDragOccurred = false;
            }
        });

        this.svgElement.addEventListener('dblclick', (e) => {
            if (this._moveSelectedIds) return;

            const target = e.target instanceof Element ? e.target : null;
            const circle = target?.closest('[data-decoration-id]') ?? null;
            const decorationId = circle?.getAttribute('data-decoration-id');
            const layerId = circle?.closest('[data-layer-id]')?.getAttribute('data-layer-id');
            if (!decorationId || !layerId) return;

            const layer = this.currentLayers.find(candidate => candidate.id === layerId);
            if (!layer?.isVisible) return;

            this._eventBus?.publish('decoration:edit-requested', { decorationId, layerId });
        });
    }

    /**
    * Bind capture-phase mousedown + pointermove/pointerup handlers for
    * rectangular and lasso selection modes.
     *
     * In 'pan' mode:  nothing extra happens; ZoomHandler takes over.
    * In either selection mode when clicking on empty SVG area:
     *   - mousedown (capture) blocks ZoomHandler's pan via stopImmediatePropagation
     *   - pointermove draws the selection rectangle
     *   - pointerup finalises, determines enclosed decorations and selects them
     * @private
     */
    _bindRectangleSelectHandlers(): void {
        let rectInProgress = false;
        let hasMoved = false;

        // Capture-phase mousedown: intercepted before ZoomHandler's bubble listener.
        this.svgElement.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            if (!this._toolModeStore || !this._selectionRect || !this._selectionLasso) return;
            const mode = this._toolModeStore.getMode();
            if (mode !== 'select' && mode !== 'lasso') return;

            const target = e.target instanceof Element ? e.target : null;
            const circle = target?.closest('[data-decoration-id]') ?? null;
            if (circle) return; // Decoration click — let normal click handler process it

            // Block ZoomHandler from starting a pan
            e.stopImmediatePropagation();

            hasMoved = false;
            rectInProgress = true;

            const svgCoords = this._getSVGCoords(e);
            if (mode === 'select') {
                this._selectionRect.start(svgCoords.x, svgCoords.y);
            } else {
                this._selectionLasso.start(svgCoords.x, svgCoords.y);
            }

            const onMove = (me: MouseEvent) => {
                if (!rectInProgress) return;
                hasMoved = true;
                const coords = this._getSVGCoords(me);
                if (mode === 'select') {
                    this._selectionRect?.update(coords.x, coords.y);
                } else {
                    this._selectionLasso?.update(coords.x, coords.y);
                }
            };

            const onUp = (me: MouseEvent) => {
                if (!rectInProgress) return;
                rectInProgress = false;
                document.removeEventListener('mousemove', onMove);
                document.removeEventListener('mouseup', onUp);

                const bounds = mode === 'select' ? this._selectionRect?.finish() : null;
                const polygon = mode === 'lasso' ? this._selectionLasso?.finish() : null;

                const selectionStore = this.selectionStore;
                if (!selectionStore) return;

                let ids: string[] | null = null;
                if (hasMoved && bounds && (bounds.width > 2 || bounds.height > 2)) {
                    // Convert the SVG-root selection bounds to decoration-group coordinates.
                    const groupOffset = this._getContainerGroupOffset();
                    ids = this._selectionRect!.getDecorationsInBounds({
                        x: bounds.x - groupOffset.x,
                        y: bounds.y - groupOffset.y,
                        width: bounds.width,
                        height: bounds.height
                    }, this.decorationCircles);
                } else if (hasMoved && polygon && polygon.length >= 3) {
                    // Decoration coordinates are local to the translated container group.
                    const groupOffset = this._getContainerGroupOffset();
                    const groupPolygon = polygon.map(point => ({
                        x: point.x - groupOffset.x,
                        y: point.y - groupOffset.y
                    }));
                    ids = this._selectionLasso!.getDecorationsInPolygon(groupPolygon, this.decorationCircles);
                }

                if (ids) {
                    // Filter to only visible-layer decorations
                    const visibleIds = ids.filter(id => {
                        const circle = this.decorationCircles.get(id);
                        if (!circle) return false;
                        const layerGroup = circle.closest('[data-layer-id]');
                        if (!layerGroup) return false;
                        const layerId = layerGroup.getAttribute('data-layer-id');
                        const layer = this.currentLayers.find(l => l.id === layerId);
                        return layer && layer.isVisible;
                    });

                    if (me.shiftKey) {
                        // Shift (with or without Ctrl): remove from selection
                        selectionStore.removeFromSelection(visibleIds);
                    } else if (me.ctrlKey || me.metaKey) {
                        // Ctrl only: additive — add to current selection
                        selectionStore.addToSelection(visibleIds);
                    } else {
                        // No modifier: replace selection
                        selectionStore.selectAll(visibleIds);
                    }
                } else if (!hasMoved) {
                    // Zero-distance click on empty area → clear selection
                    selectionStore.clearSelection();
                }
            };

            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
        }, true); // capture phase
    }

    /**
     * Convert a MouseEvent's clientX/Y to SVG coordinate space.
     * @param {MouseEvent} e
     * @returns {{ x: number, y: number }}
     * @private
     */
    /**
     * Return the {x, y} translation from the container group's transform attribute.
     * Decoration cx/cy values are in this group's local coordinate space, so the
     * result is used to shift selection bounds into that same space before hit-testing.
     * @returns {{ x: number, y: number }}
     * @private
     */
    _getContainerGroupOffset(): { x: number; y: number } {
        if (!this._containerGroup) return { x: 0, y: 0 };
        const transform = this._containerGroup.getAttribute('transform') || '';
        const match = /translate\(\s*([+-]?\d*\.?\d+)\s*,\s*([+-]?\d*\.?\d+)\s*\)/.exec(transform);
        if (!match) return { x: 0, y: 0 };
        return { x: parseFloat(match[1]), y: parseFloat(match[2]) };
    }

    _getSVGCoords(e: MouseEvent): DOMPoint | { x: number; y: number } {
        let point: DOMPoint;
        try {
            // createSVGPoint is standard but may be unavailable in some JSDOM versions
            point = this.svgElement.createSVGPoint();
            point.x = e.clientX;
            point.y = e.clientY;
            const ctm = this.svgElement.getScreenCTM();
            if (ctm) {
                return point.matrixTransform(ctm.inverse());
            }
        } catch (_) { /* fallback below */ }

        // Fallback: subtract bounding rect
        const rect = this.svgElement.getBoundingClientRect();
        return {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
    }

    /**
     * Update visual selection highlights on decoration circles.
     * @private
     */
    _updateSelectionHighlights(): void {
        for (const [id, circle] of this.decorationCircles) {
            if (this.selectionStore && this.selectionStore.isSelected(id)) {
                circle.classList.add('selected-decoration');
                // Move to end of parent so it renders on top of non-selected decorations
                if (circle.parentNode) {
                    circle.parentNode.appendChild(circle);
                }
            } else {
                circle.classList.remove('selected-decoration');
            }
        }
    }

    /**
     * Set the selection store (for late binding)
     * @param {SelectionStore} selectionStore
     */
    setSelectionStore(selectionStore: SelectionStoreLike): void {
        this.selectionStore = selectionStore;
    }

    /**
     * Set the ToolModeStore (for late binding).
     * Creates a SelectionRectangle on the SVG for rectangle selection.
     * @param {import('../stores/ToolModeStore.js').ToolModeStore} toolModeStore
     */
    setToolModeStore(toolModeStore: ToolModeStoreLike): void {
        this._toolModeStore = toolModeStore;
        this._selectionRect = new SelectionRectangle(this.svgElement);
        this._selectionLasso = new SelectionLasso(this.svgElement);

        const shortcutHint = document.createElement('div');
        shortcutHint.className = 'selection-shortcut-hint';
        shortcutHint.setAttribute('role', 'note');
        shortcutHint.setAttribute('aria-label', 'Selection shortcuts');
        shortcutHint.hidden = true;

        const addHint = document.createElement('span');
        addHint.innerHTML = '<kbd>Ctrl</kbd> / <kbd>Cmd</kbd> Add to selection';
        const removeHint = document.createElement('span');
        removeHint.innerHTML = '<kbd>Shift</kbd> Remove from selection';
        shortcutHint.append(addHint, removeHint);
        this.svgElement.parentElement?.appendChild(shortcutHint);
        this._selectionShortcutHint = shortcutHint;

        const updateToolMode = (mode: string) => {
            const selectionMode = mode === 'select' || mode === 'lasso';
            this.svgElement.style.cursor = selectionMode ? 'crosshair' : 'grab';
            if (this._selectionShortcutHint) {
                this._selectionShortcutHint.hidden = !selectionMode;
            }
            this._updateSelectionIndicator();
        };
        updateToolMode(toolModeStore.getMode());
        toolModeStore.subscribe(updateToolMode);

        this._initSelectionModeIndicator();
    }

    /**
     * Create and manage the floating +/- indicator near the cursor in select mode.
     * @private
     */
    _initSelectionModeIndicator(): void {
        const indicator = document.createElement('div');
        indicator.className = 'selection-mode-indicator';
        indicator.setAttribute('aria-hidden', 'true');
        document.body.appendChild(indicator);
        this._selectionIndicator = indicator;
        this._indicatorMouseX = 0;
        this._indicatorMouseY = 0;
        this._indicatorCtrl = false;
        this._indicatorShift = false;

        const update = () => this._updateSelectionIndicator();

        this.svgElement.addEventListener('mousemove', (e) => {
            this._indicatorMouseX = e.clientX;
            this._indicatorMouseY = e.clientY;
            this._indicatorCtrl = e.ctrlKey || e.metaKey;
            this._indicatorShift = e.shiftKey;
            update();
        });

        this.svgElement.addEventListener('mouseleave', () => {
            if (this._selectionIndicator) {
                this._selectionIndicator.style.display = 'none';
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Control' || e.key === 'Meta') this._indicatorCtrl = true;
            if (e.key === 'Shift') this._indicatorShift = true;
            update();
        });

        document.addEventListener('keyup', (e) => {
            if (e.key === 'Control' || e.key === 'Meta') this._indicatorCtrl = false;
            if (e.key === 'Shift') this._indicatorShift = false;
            update();
        });
    }

    /**
     * Update the selection mode indicator position and label.
     * @private
     */
    _updateSelectionIndicator(): void {
        const el = this._selectionIndicator;
        if (!el) return;

        const mode = this._toolModeStore?.getMode();
        const inSelectMode = mode === 'select' || mode === 'lasso';
        if (!inSelectMode) {
            el.style.display = 'none';
            return;
        }

        if (this._indicatorShift) {
            el.textContent = '−';
            el.className = 'selection-mode-indicator selection-mode-indicator--remove';
        } else if (this._indicatorCtrl) {
            el.textContent = '+';
            el.className = 'selection-mode-indicator selection-mode-indicator--add';
        } else {
            el.style.display = 'none';
            return;
        }

        el.style.display = 'block';
        el.style.left = (this._indicatorMouseX + 18) + 'px';
        el.style.top = (this._indicatorMouseY + 18) + 'px';
    }

    /**
     * Set the AppService reference (for late binding)
     * @param {AppService} appService
     */
    setAppService(appService: AppServiceLike): void {
        this.appService = appService;
    }

    setEventBus(eventBus: MoveEventBusLike): void {
        this._eventBus = eventBus;
    }

    beginMoveSelected(): MovePosition | null {
        this._toolModeStore?.setMode?.('pan');
        const selectedIds = new Set(this.selectionStore?.getSelectedIds() ?? []);
        this._moveOriginals.clear();
        for (const layer of this.currentLayers) {
            for (const decoration of this._getLayerDecorations(layer)) {
                if (!selectedIds.has(decoration.uid) || !decoration.position) continue;
                this._moveOriginals.set(decoration.uid, {
                    layerId: layer.id,
                    decoration,
                    position: {
                        x: decoration.position.x,
                        y: decoration.position.y,
                        z: decoration.position.z ?? 0
                    },
                    rotation: decoration.position.rotation ?? 0
                });
            }
        }
        this._moveSelectedIds = new Set(this._moveOriginals.keys());
        if (this._moveOriginals.size === 0) return null;

        const records = Array.from(this._moveOriginals.values());
        this._moveStartPosition = {
            x: records.reduce((sum, item) => sum + item.position.x, 0) / records.length,
            y: records.reduce((sum, item) => sum + item.position.y, 0) / records.length,
            z: records.reduce((sum, item) => sum + item.position.z, 0) / records.length
        };
        this._moveCurrentPosition = { x: 0, y: 0, z: 0 };
        this._moveAsCopy = false;
        this.svgElement.classList.add('moving-selected-decorations');
        this._eventBus?.publish('move:selected-position-changed', { ...this._moveCurrentPosition });
        this._renderMoveSelectedPreview();
        return { ...this._moveCurrentPosition };
    }

    async commitMoveSelected(): Promise<void> {
        const originals = Array.from(this._moveOriginals.values());
        const start = this._moveStartPosition;
        const target = this._moveCurrentPosition;
        if (originals.length === 0 || !start || !target || !this.appService) {
            this.cancelMoveSelected();
            return;
        }

        const deltaX = target.x;
        const deltaY = target.y;
        const deltaZ = target.z;

        if (this._moveAsCopy) {
            let targetLayerId = this._moveCopyTargetLayerId;
            if (!targetLayerId || targetLayerId === NEW_LAYER_TARGET_ID) {
                const createdLayer = await this.appService.execute({
                    type: 'CreateLayerCommand',
                    payload: { isVisible: true }
                }) as { id?: string } | undefined;
                targetLayerId = createdLayer?.id ?? null;
            }
            if (!targetLayerId) {
                this.cancelMoveSelected();
                return;
            }

            const result = await this.appService.execute({
                type: 'CopyDecorationsCommand',
                payload: { decorationIds: originals.map(item => item.decoration.uid), targetLayerId }
            }) as { decorationIds?: string[] } | undefined;
            const copiedIds = result?.decorationIds ?? [];
            for (let index = 0; index < Math.min(originals.length, copiedIds.length); index++) {
                const record = originals[index];
                await this.appService.execute({
                    type: 'UpdateDecorationCommand',
                    payload: {
                        layerId: targetLayerId,
                        decorationId: copiedIds[index],
                        position: {
                            x: record.position.x + deltaX,
                            y: record.position.y + deltaY,
                            z: record.position.z + deltaZ,
                            rotation: record.rotation
                        }
                    }
                });
            }
            if (copiedIds.length > 0) this.selectionStore?.selectAll(copiedIds);
        } else {
            await this.appService.execute({
                type: 'UpdateDecorationsCommand',
                payload: {
                    updates: originals.map(record => ({
                        layerId: record.layerId,
                        decorationId: record.decoration.uid,
                        position: {
                            x: record.position.x + deltaX,
                            y: record.position.y + deltaY,
                            z: record.position.z + deltaZ,
                            rotation: record.rotation
                        }
                    }))
                }
            });
        }

        this.cancelMoveSelected();
    }

    cancelMoveSelected(): void {
        this._moveSelectedIds = null;
        this._moveOriginals.clear();
        this._moveStartPosition = null;
        this._moveCurrentPosition = null;
        this._moveAsCopy = false;
        this._moveCopyTargetLayerId = null;
        this.svgElement.classList.remove('moving-selected-decorations');
        domHelpers.empty(this._moveSelectedPreviewGroup);
        this._moveSelectedPreviewCircles.clear();
        this._moveSelectedCenterMarker = null;
        this.updateDecorationPositions(this.currentLayers);
    }

    setMoveSelectedPosition(position: MovePosition): void {
        if (!this._moveStartPosition || ![position.x, position.y, position.z].every(Number.isFinite)) return;
        this._moveCurrentPosition = { ...position };
        this._eventBus?.publish('move:selected-position-changed', { ...position });
        this.updateDecorationPositions(this.currentLayers);
        this._renderMoveSelectedPreview();
    }

    setMoveSelectedCopyEnabled(enabled: boolean): void {
        this._moveAsCopy = enabled;
        this.updateDecorationPositions(this.currentLayers);
        this._renderMoveSelectedPreview();
    }

    setMoveSelectedCopyTargetLayer(layerId: string): void {
        this._moveCopyTargetLayerId = layerId;
    }

    _getLayerDecorations(layer: MapViewerLayer): Decoration[] {
        return layer.getAllDecorations?.() ?? (layer.decorations instanceof Map
            ? Array.from(layer.decorations.values())
            : layer.decorations ?? []);
    }

    setExtendPatternPreview(
        decorations: ExtendPatternPreviewDecoration[],
        guidePoints: PatternGuidePoint[] = [],
        arcCenter: ExtendPatternArcCenter | null = null
    ): void {
        this._restoreExtendPatternSource();
        this._extendPatternPreviews = decorations.map(decoration => ({ ...decoration, position: { ...decoration.position } }));
        this._extendPatternGuidePoints = guidePoints.map(point => ({ ...point }));
        this._extendPatternArcCenter = arcCenter ? { ...arcCenter, position: { ...arcCenter.position } } : null;
        this._extendPatternHiddenSourceId = decorations.find(decoration => decoration.sourceDecorationId)?.sourceDecorationId ?? null;
        this._renderExtendPatternPreview();
    }

    _restoreExtendPatternSource(): void {
        if (this._extendPatternHiddenSourceId) {
            this.decorationCircles.get(this._extendPatternHiddenSourceId)?.classList.remove('extend-pattern-source-hidden');
        }
        this._extendPatternHiddenSourceId = null;
    }

    _renderExtendPatternPreview(): void {
        domHelpers.empty(this._extendPatternPreviewGroup);
        if ((this._extendPatternPreviews.length === 0 && this._extendPatternGuidePoints.length === 0) || !window.xZoom || !window.yZoom) return;
        if (this._extendPatternHiddenSourceId) {
            this.decorationCircles.get(this._extendPatternHiddenSourceId)?.classList.add('extend-pattern-source-hidden');
        }

        const guidePoints = this._extendPatternGuidePoints.map(point => ({
            x: window.xZoom!(point.x),
            y: window.yZoom!(point.y)
        })).filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
        if (guidePoints.length > 1) {
            const guideLine = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            guideLine.setAttribute('class', 'extend-pattern-guide-line');
            guideLine.setAttribute('d', guidePoints.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x},${point.y}`).join(' '));
            guideLine.setAttribute('fill', 'none');
            guideLine.setAttribute('pointer-events', 'none');
            this._extendPatternPreviewGroup.appendChild(guideLine);
        }

        if (this._extendPatternArcCenter) {
            const center = this._extendPatternArcCenter.position;
            const marker = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            marker.setAttribute('class', 'extend-pattern-arc-center');
            marker.setAttribute('cx', String(window.xZoom(center.x)));
            marker.setAttribute('cy', String(window.yZoom(center.y)));
            marker.setAttribute('r', '7');
            marker.setAttribute('data-pattern-center', '');
            marker.setAttribute('aria-label', 'Drag to move arc center');
            marker.setAttribute('role', 'slider');
            marker.setAttribute('pointer-events', 'all');
            marker.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.stopPropagation();
                const arcCenter = this._extendPatternArcCenter;
                if (!arcCenter) return;
                const move = (moveEvent: PointerEvent) => {
                    const mapPosition = this._getMapPositionFromClient(moveEvent.clientX, moveEvent.clientY);
                    if (!mapPosition) return;
                    const snappedPosition = moveEvent.altKey
                        ? projectToPerpendicularBisector(mapPosition, arcCenter.chord.start, arcCenter.chord.end)
                        : mapPosition;
                    this._eventBus?.publish(arcCenter.eventName, {
                        ...arcCenter.position,
                        x: snappedPosition.x,
                        y: snappedPosition.y
                    });
                };
                const finish = () => {
                    document.removeEventListener('pointermove', move);
                    document.removeEventListener('pointerup', finish);
                    document.removeEventListener('pointercancel', finish);
                    this._eventBus?.publish(arcCenter.finishEventName, {});
                };
                document.addEventListener('pointermove', move);
                document.addEventListener('pointerup', finish);
                document.addEventListener('pointercancel', finish);
            });
            marker.addEventListener('click', event => event.stopPropagation());
            this._extendPatternPreviewGroup.appendChild(marker);
        }

        for (const decoration of this._extendPatternPreviews) {
            const circle = this.createDecorationElement(decoration, decoration.color);
            if (!circle) continue;
            circle.classList.add('extend-pattern-preview');
            circle.removeAttribute('data-decoration-id');
            circle.setAttribute('pointer-events', 'none');
            if (decoration.sourceDecorationId) {
                circle.setAttribute('data-preview-source-id', decoration.sourceDecorationId);
            }
            circle.setAttribute('cx', String(window.xZoom(decoration.position.x)));
            circle.setAttribute('cy', String(window.yZoom(decoration.position.y)));
            this._extendPatternPreviewGroup.appendChild(circle);
        }
    }

    private _getMapPositionFromClient(clientX: number, clientY: number): PatternGuidePoint | null {
        const xScale = this.zoomStore.getXZoom?.();
        const yScale = this.zoomStore.getYZoom?.();
        if (!xScale || !yScale) return null;
        const transform = this._extendPatternPreviewGroup.getScreenCTM();
        if (!transform) return null;
        const point = this.svgElement.createSVGPoint();
        point.x = clientX;
        point.y = clientY;
        const localPoint = point.matrixTransform(transform.inverse());
        const invert = (scale: LinearScaleLike, coordinate: number): number | null => {
            const domain = scale.domain();
            const range = scale.range();
            if (domain.length < 2 || range.length < 2 || range[1] === range[0]) return null;
            return domain[0] + (coordinate - range[0]) * (domain[1] - domain[0]) / (range[1] - range[0]);
        };
        const x = invert(xScale, localPoint.x);
        const y = invert(yScale, localPoint.y);
        return x === null || y === null ? null : { x, y };
    }

    _renderMoveSelectedPreview(): void {
        const xZoom = window.xZoom;
        const yZoom = window.yZoom;
        if (!this._moveSelectedIds || !this._moveStartPosition || !this._moveCurrentPosition || !xZoom || !yZoom) {
            domHelpers.empty(this._moveSelectedPreviewGroup);
            this._moveSelectedPreviewCircles.clear();
            this._moveSelectedCenterMarker = null;
            return;
        }

        const visibleIds = new Set<string>();
        for (const layer of this.currentLayers) {
            if (!layer.isVisible) continue;
            for (const decoration of this._getLayerDecorations(layer)) {
                if (!this._moveSelectedIds.has(decoration.uid) || !decoration.position) continue;
                visibleIds.add(decoration.uid);
                let circle = this._moveSelectedPreviewCircles.get(decoration.uid);
                if (!circle) {
                    circle = this.createDecorationElement(decoration, layer.color) ?? undefined;
                    if (!circle) continue;
                    circle.classList.add('move-selected-preview');
                    circle.removeAttribute('data-decoration-id');
                    circle.setAttribute('data-preview-source-id', decoration.uid);
                    circle.setAttribute('aria-hidden', 'true');
                    circle.setAttribute('pointer-events', 'none');
                    this._moveSelectedPreviewCircles.set(decoration.uid, circle);
                    this._moveSelectedPreviewGroup.appendChild(circle);
                }
                circle.classList.toggle('move-copy-preview', this._moveAsCopy);
                circle.setAttribute('cx', String(xZoom(decoration.position.x + this._moveCurrentPosition.x)));
                circle.setAttribute('cy', String(yZoom(decoration.position.y + this._moveCurrentPosition.y)));
            }
        }

        for (const [id, circle] of this._moveSelectedPreviewCircles) {
            if (!visibleIds.has(id)) {
                circle.remove();
                this._moveSelectedPreviewCircles.delete(id);
            }
        }

        let guideLine = this._moveSelectedPreviewGroup.querySelector<SVGLineElement>('.move-selected-guide-line');
        if (!guideLine) {
            guideLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            guideLine.setAttribute('class', 'move-selected-guide-line');
            guideLine.setAttribute('pointer-events', 'none');
            this._moveSelectedPreviewGroup.insertBefore(guideLine, this._moveSelectedPreviewGroup.firstChild);
        }
        guideLine.setAttribute('x1', String(xZoom(this._moveStartPosition.x)));
        guideLine.setAttribute('y1', String(yZoom(this._moveStartPosition.y)));
        guideLine.setAttribute('x2', String(xZoom(this._moveStartPosition.x + this._moveCurrentPosition.x)));
        guideLine.setAttribute('y2', String(yZoom(this._moveStartPosition.y + this._moveCurrentPosition.y)));

        if (!this._moveSelectedCenterMarker) {
            const marker = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            this._moveSelectedCenterMarker = marker;
            marker.setAttribute('class', 'move-selected-center-marker');
            marker.setAttribute('r', '8');
            marker.setAttribute('data-move-center', '');
            marker.setAttribute('aria-label', 'Drag to move selected decorations');
            marker.setAttribute('role', 'slider');
            marker.setAttribute('pointer-events', 'all');
            marker.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.stopPropagation();
                const move = (moveEvent: PointerEvent) => {
                    const mapPosition = this._getMapPositionFromClient(moveEvent.clientX, moveEvent.clientY);
                    if (!mapPosition || !this._moveStartPosition || !this._moveCurrentPosition) return;
                    this.setMoveSelectedPosition({
                        x: mapPosition.x - this._moveStartPosition.x,
                        y: mapPosition.y - this._moveStartPosition.y,
                        z: this._moveCurrentPosition.z
                    });
                };
                const finish = () => {
                    document.removeEventListener('pointermove', move);
                    document.removeEventListener('pointerup', finish);
                    document.removeEventListener('pointercancel', finish);
                };
                document.addEventListener('pointermove', move);
                document.addEventListener('pointerup', finish);
                document.addEventListener('pointercancel', finish);
            });
            marker.addEventListener('click', event => event.stopPropagation());
        }
        this._moveSelectedCenterMarker.setAttribute('cx', String(xZoom(this._moveStartPosition.x + this._moveCurrentPosition.x)));
        this._moveSelectedCenterMarker.setAttribute('cy', String(yZoom(this._moveStartPosition.y + this._moveCurrentPosition.y)));
        this._moveSelectedPreviewGroup.appendChild(this._moveSelectedCenterMarker);
    }

    /**
     * Set the shared ContextMenu instance
     * @param {ContextMenu} contextMenu
     */
    setContextMenu(contextMenu: ContextMenuLike): void {
        this._contextMenu = contextMenu;
        this._bindContextMenuHandler();
        this._bindDragHandlers();
    }

    /**
     * Bind right-click context menu on selected decoration circles.
     * @private
     */
    _bindContextMenuHandler(): void {
        this.svgElement.addEventListener('contextmenu', (e) => {
            const contextMenu = this._contextMenu;
            const selectionStore = this.selectionStore;
            const appService = this.appService;
            if (!contextMenu || !selectionStore || !appService) return;

            const target = e.target instanceof Element ? e.target : null;
            const circle = target?.closest('[data-decoration-id]') ?? null;
            if (!circle) return;

            const decorationId = circle.getAttribute('data-decoration-id');
            if (!decorationId) return;

            // Check visible layer
            const layerGroup = circle.closest('[data-layer-id]');
            if (layerGroup) {
                const layerId = layerGroup.getAttribute('data-layer-id');
                const layer = this.currentLayers.find(l => l.id === layerId);
                if (layer && !layer.isVisible) return;
            }

            // If right-clicked decoration is not selected, select it first
            if (!selectionStore.isSelected(decorationId)) {
                selectionStore.selectDecoration(decorationId);
            }

            e.preventDefault();

            const selectedIds = selectionStore.getSelectedIds();
            const count = selectedIds.length;
            const state = this.appStore.getState();
            const layers = state.layers || [];
            const layerId = layerGroup?.getAttribute('data-layer-id');

            const clickedLayer = layers.find(layer => layer.id === layerId);
            const layerDecorations = clickedLayer
                ? (clickedLayer.getAllDecorations?.() ?? (clickedLayer.decorations instanceof Map
                    ? Array.from(clickedLayer.decorations.values())
                    : clickedLayer.decorations ?? []))
                : [];
            const layerDecorationIds = layerDecorations.map(decoration => decoration.uid);

            const visibleDecorations = layers
                .filter(layer => layer.isVisible)
                .flatMap(layer => layer.getAllDecorations?.() ?? (layer.decorations instanceof Map
                    ? Array.from(layer.decorations.values())
                    : layer.decorations ?? []));
            const clickedDecoration = visibleDecorations.find(decoration => decoration.uid === decorationId);

            const moveSubmenu = layers.filter(layer => layer.id !== layerId).map(l => ({
                label: l.name || `Layer ${l.id}`,
                action: () => {
                    void appService.execute({
                        type: 'MoveDecorationsCommand',
                        payload: { decorationIds: selectedIds, targetLayerId: l.id }
                    });
                }
            }));
            moveSubmenu.push({
                label: 'New Layer',
                action: async () => {
                    const createdLayer = await appService.execute({
                        type: 'CreateLayerCommand',
                        payload: { isVisible: true }
                    }) as { id?: string } | undefined;
                    if (createdLayer?.id) {
                        await appService.execute({
                            type: 'MoveDecorationsCommand',
                            payload: { decorationIds: selectedIds, targetLayerId: createdLayer.id }
                        });
                    }
                }
            });
            const copySubmenu = layers.map(layer => ({
                label: layer.name || `Layer ${layer.id}`,
                action: () => {
                    void appService.execute({
                        type: 'CopyDecorationsCommand',
                        payload: { decorationIds: selectedIds, targetLayerId: layer.id }
                    });
                }
            }));
            copySubmenu.push({
                label: 'New Layer',
                action: async () => {
                    const createdLayer = await appService.execute({
                        type: 'CreateLayerCommand',
                        payload: { isVisible: true }
                    }) as { id?: string } | undefined;
                    if (createdLayer?.id) {
                        await appService.execute({
                            type: 'CopyDecorationsCommand',
                            payload: { decorationIds: selectedIds, targetLayerId: createdLayer.id }
                        });
                    }
                }
            });

            const items: Array<{ label: string; action?: () => void; submenu?: Array<{ label: string; action: () => void }> }> = [];
            items.push({
                label: `Select All in Layer (${layerDecorationIds.length})`,
                action: () => selectionStore.selectAll(layerDecorationIds)
            });
            if (clickedDecoration) {
                const sameTypeIds = visibleDecorations
                    .filter(decoration => decoration.id === clickedDecoration.id)
                    .map(decoration => decoration.uid);
                if (sameTypeIds.length > 1) {
                    items.push({
                        label: `Select All of Same Type (${sameTypeIds.length})`,
                        action: () => selectionStore.selectAll(sameTypeIds)
                    });
                }
            }
            items.push({ label: 'Move to Layer', submenu: moveSubmenu });
            items.push({ label: 'Copy to', submenu: copySubmenu });
            items.push({
                label: `Delete ${count} Decoration${count > 1 ? 's' : ''}`,
                action: () => {
                    void appService.execute({
                        type: 'DeleteDecorationsCommand',
                        payload: { decorationIds: selectedIds }
                    });
                }
            });

            contextMenu.show(e.clientX, e.clientY, items);
        });
    }

    /**
     * Bind dragstart on SVG decoration circles for DnD to Layer Panel.
     * SVG elements don't have native draggable support, so we use
     * mousedown + mousemove to initiate a manual drag via a hidden helper element.
     * @private
     */
    _bindDragHandlers(): void {
        // Use a helper HTML element overlaid on SVG to enable native drag
        let dragHelper: HTMLDivElement | null = null;

        this.svgElement.addEventListener('mousedown', (e) => {
            const selectionStore = this.selectionStore;
            if (!selectionStore) return;
            if (e.button !== 0) return; // left click only

            const target = e.target instanceof Element ? e.target : null;
            const circle = target?.closest('[data-decoration-id]') ?? null;
            if (!circle) return;

            const decorationId = circle.getAttribute('data-decoration-id');
            if (!decorationId || !selectionStore.isSelected(decorationId)) return;

            // Create a hidden draggable helper element for native HTML DnD
            const helperElement = document.createElement('div');
            dragHelper = helperElement;
            helperElement.setAttribute('draggable', 'true');
            helperElement.style.position = 'fixed';
            helperElement.style.left = `${e.clientX - 5}px`;
            helperElement.style.top = `${e.clientY - 5}px`;
            helperElement.style.width = '10px';
            helperElement.style.height = '10px';
            helperElement.style.opacity = '0';
            helperElement.style.pointerEvents = 'none';
            helperElement.style.zIndex = '9999';
            document.body.appendChild(helperElement);

            helperElement.addEventListener('dragstart', (de) => {
                const currentSelectionStore = this.selectionStore;
                const dataTransfer = de.dataTransfer;
                if (!currentSelectionStore || !dataTransfer) return;
                const selectedIds = currentSelectionStore.getSelectedIds();
                dataTransfer.setData('application/x-decoration-ids', JSON.stringify(selectedIds));
                dataTransfer.effectAllowed = 'move';

                const count = selectedIds.length;
                if (count > 0) {
                    const dragImage = document.createElement('div');
                    dragImage.className = 'decoration-drag-image';
                    dragImage.textContent = `${count} decoration${count > 1 ? 's' : ''}`;
                    dragImage.style.position = 'absolute';
                    dragImage.style.top = '-9999px';
                    document.body.appendChild(dragImage);
                    dataTransfer.setDragImage(dragImage, 0, 0);
                    setTimeout(() => document.body.removeChild(dragImage), 0);
                }
            });

            helperElement.addEventListener('dragend', () => {
                if (dragHelper && dragHelper.parentNode) {
                    dragHelper.parentNode.removeChild(dragHelper);
                }
                dragHelper = null;
            });

            // Programmatically trigger dragstart on the helper
            // Use a small delay so the helper is in the DOM
            setTimeout(() => {
                const currentHelper = dragHelper;
                if (currentHelper) {
                    const dragEvent = new DragEvent('dragstart', {
                        bubbles: true,
                        cancelable: true,
                        dataTransfer: new DataTransfer()
                    });
                    currentHelper.dispatchEvent(dragEvent);
                }
            }, 0);
        });
    }
}

export { MapViewer };
