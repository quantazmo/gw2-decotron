/**
 * ZoomHandler owns zoom and pan interaction state for the map viewport.
 */
import { Logger } from '../application/Logger.ts';
import { UI_LAYOUT, ZOOM } from '../config/constants.js';
import { ZoomScale, ZoomStore } from './stores/ZoomStore.ts';

export type PanZoomTransform = { k: number; x: number; y: number };
export type ZoomCallbackTransform = PanZoomTransform & {
    rescaleX(baseScale: ZoomScale): ZoomScale;
    rescaleY(baseScale: ZoomScale): ZoomScale;
};

export type ZoomHandlerOptions = {
    minZoom?: number;
    maxZoom?: number;
    eventBus?: { publish(eventType: string, data: unknown): void } | null;
};

export type ZoomHandlerApi = {
    on(eventType: 'zoom', callback: (transform: ZoomCallbackTransform) => void): ZoomHandlerApi;
    getTransform(): PanZoomTransform;
    reset(): void;
    setTransform(transform: Partial<PanZoomTransform> & Pick<PanZoomTransform, 'k'>): void;
    setInteractionsEnabled(enabled: boolean): void;
    setZoomEnabled(enabled: boolean): void;
    zoomIn(centerX?: number, centerY?: number): void;
    zoomOut(centerX?: number, centerY?: number): void;
    zoomBy(factor: number, centerX?: number, centerY?: number): void;
    panBy(deltaX: number, deltaY: number): void;
    fitArea(area: { min: { x: number; y: number }; width: number; height: number }, viewport?: { width: number; height: number }, padding?: number): void;
    fitPoints(points: Array<{ x: number; y: number }>, viewport?: { width: number; height: number }, padding?: number): void;
    destroy(): void;
    transform: ZoomCallbackTransform;
};

export class ZoomHandler implements ZoomHandlerApi {
    private readonly svgElement: SVGElement;
    private readonly zoomStore: ZoomStore;
    private readonly eventBus: ZoomHandlerOptions['eventBus'];
    private transformState: PanZoomTransform = { k: 1, x: 0, y: 0 };
    private isPanning = false;
    private interactionsEnabled = true;
    private zoomEnabled = true;
    private destroyed = false;
    private cursorBeforeLock = '';
    private panStartX = 0;
    private panStartY = 0;
    private panStartTransformX = 0;
    private panStartTransformY = 0;
    private pendingUpdate = false;
    private pendingAnimationFrame: number | null = null;
    private readonly callbacks: Array<(transform: ZoomCallbackTransform) => void> = [];

    constructor(svgElement: SVGElement, zoomStore: ZoomStore, options: ZoomHandlerOptions = {}) {
        this.svgElement = svgElement;
        this.zoomStore = zoomStore;
        this.eventBus = options.eventBus ?? null;
        zoomStore.setZoomLimits(
            options.minZoom ?? ZOOM.MIN_LEVEL,
            options.maxZoom ?? ZOOM.MAX_LEVEL
        );

        svgElement.addEventListener('wheel', this.handleWheel, { passive: false });
        svgElement.addEventListener('mousedown', this.handleMouseDown);
        document.addEventListener('mousemove', this.handleMouseMove);
        document.addEventListener('mouseup', this.handleMouseUp);
        svgElement.style.cursor = 'grab';
    }

    static getContainerDimensions(container?: HTMLElement | null): { width: number; height: number } {
        if (container) {
            return {
                width: Math.max(1, container.clientWidth - UI_LAYOUT.MARGIN_LEFT - UI_LAYOUT.MARGIN_RIGHT),
                height: Math.max(1, container.clientHeight - UI_LAYOUT.MARGIN_TOP - UI_LAYOUT.MARGIN_BOTTOM)
            };
        }
        return {
            width: Math.max(1, window.innerWidth - UI_LAYOUT.MARGIN_LEFT - UI_LAYOUT.MARGIN_RIGHT),
            height: Math.max(1, window.innerHeight - UI_LAYOUT.MARGIN_TOP - UI_LAYOUT.MARGIN_BOTTOM)
        };
    }

    private getViewportSize(): { width: number; height: number } {
        const rect = this.svgElement.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            return { width: rect.width, height: rect.height };
        }
        const container = this.svgElement.closest('#map-container') as HTMLElement | null;
        return ZoomHandler.getContainerDimensions(container);
    }

    private getDefaultCenter(): { x: number; y: number } {
        const rect = this.svgElement.getBoundingClientRect();
        const viewport = this.getViewportSize();
        return {
            x: rect.width > 0 ? rect.width / 2 : viewport.width / 2,
            y: rect.height > 0 ? rect.height / 2 : viewport.height / 2
        };
    }

    private clampZoom(zoom: number): number {
        const limits = this.zoomStore.getZoomLimits();
        return Math.max(limits.min, Math.min(limits.max, zoom));
    }

    private rescale(baseScale: ZoomScale, axis: 'x' | 'y'): ZoomScale {
        if (!baseScale || typeof baseScale !== 'function') return baseScale;

        const domain = baseScale.domain();
        const range = baseScale.range();
        if (domain.length < 2 || range.length < 2) return baseScale;
        const rangeMin = range[0];
        const rangeMax = range[1];
        const domainMin = domain[0];
        const domainMax = domain[1];
        const rangeSpan = rangeMax - rangeMin;
        if (rangeSpan === 0) return baseScale;

        const offset = axis === 'x' ? this.transformState.x : this.transformState.y;
        const scale = this.transformState.k;
        const baseScreenMin = (rangeMin - offset) / scale;
        const baseScreenMax = (rangeMax - offset) / scale;
        const domainSpan = domainMax - domainMin;
        const newDomainMin = domainMin + (baseScreenMin - rangeMin) / rangeSpan * domainSpan;
        const newDomainMax = domainMin + (baseScreenMax - rangeMin) / rangeSpan * domainSpan;
        return baseScale.copy().domain([newDomainMin, newDomainMax]);
    }

    private createTransformObject(): ZoomCallbackTransform {
        return {
            k: this.transformState.k,
            x: this.transformState.x,
            y: this.transformState.y,
            rescaleX: (baseScale: ZoomScale) => this.rescale(baseScale, 'x'),
            rescaleY: (baseScale: ZoomScale) => this.rescale(baseScale, 'y')
        };
    }

    private syncStoreTransform(): void {
        const store = this.zoomStore as ZoomStore & {
            setTransform?: (transform: { scaleX: number; scaleY: number; translateX: number; translateY: number }) => void;
        };
        store.setTransform?.({
            scaleX: this.transformState.k,
            scaleY: this.transformState.k,
            translateX: this.transformState.x,
            translateY: this.transformState.y
        });
    }

    private notifyZoomChange(): void {
        const transform = this.createTransformObject();
        this.syncStoreTransform();
        this.callbacks.forEach(callback => {
            try {
                callback(transform);
            } catch (error) {
                Logger.error('ZoomHandler', 'Error in zoom callback:', error);
            }
        });
        this.eventBus?.publish('zoom:changed', {
            scale: this.transformState.k,
            translateX: this.transformState.x,
            translateY: this.transformState.y
        });
    }

    private cancelPendingUpdate(): void {
        if (this.pendingAnimationFrame !== null) {
            cancelAnimationFrame(this.pendingAnimationFrame);
            this.pendingAnimationFrame = null;
        }
        this.pendingUpdate = false;
    }

    private handleWheel = (event: WheelEvent): void => {
        event.preventDefault();
        if (this.destroyed || !this.zoomEnabled) return;

        const rect = this.svgElement.getBoundingClientRect();
        const centerX = event.clientX - rect.left;
        const centerY = event.clientY - rect.top;
        this.zoomBy(event.deltaY < 0 ? ZOOM.WHEEL_FACTOR : 1 / ZOOM.WHEEL_FACTOR, centerX, centerY);
    };

    private handleMouseDown = (event: MouseEvent): void => {
        if (this.destroyed || !this.interactionsEnabled) return;
        if (event.button !== 0 && event.button !== 1) return;
        if (event.target instanceof Element && event.target.closest('[data-pattern-center], [data-move-center]')) return;

        this.isPanning = true;
        this.panStartX = event.clientX;
        this.panStartY = event.clientY;
        this.panStartTransformX = this.transformState.x;
        this.panStartTransformY = this.transformState.y;
        this.svgElement.style.cursor = 'grabbing';
    };

    private handleMouseMove = (event: MouseEvent): void => {
        if (this.destroyed || !this.interactionsEnabled || !this.isPanning) return;

        this.transformState = {
            k: this.transformState.k,
            x: this.panStartTransformX + event.clientX - this.panStartX,
            y: this.panStartTransformY + event.clientY - this.panStartY
        };

        if (!this.pendingUpdate) {
            this.pendingUpdate = true;
            this.pendingAnimationFrame = requestAnimationFrame(() => {
                this.pendingAnimationFrame = null;
                this.pendingUpdate = false;
                this.notifyZoomChange();
            });
        }
    };

    private handleMouseUp = (): void => {
        if (!this.isPanning) return;
        this.isPanning = false;
        this.svgElement.style.cursor = this.interactionsEnabled ? 'grab' : 'not-allowed';
        this.cancelPendingUpdate();
        this.notifyZoomChange();
    };

    on(eventType: 'zoom', callback: (transform: ZoomCallbackTransform) => void): ZoomHandlerApi {
        if (eventType === 'zoom' && !this.callbacks.includes(callback)) {
            this.callbacks.push(callback);
        }
        return this;
    }

    getTransform(): PanZoomTransform {
        return { ...this.transformState };
    }

    get transform(): ZoomCallbackTransform {
        return this.createTransformObject();
    }

    reset(): void {
        this.transformState = { k: 1, x: 0, y: 0 };
        this.notifyZoomChange();
    }

    setInteractionsEnabled(enabled: boolean): void {
        if (!enabled) this.cursorBeforeLock = this.svgElement.style.cursor;
        this.interactionsEnabled = enabled;
        this.zoomEnabled = enabled;
        if (!enabled && this.isPanning) {
            this.isPanning = false;
            this.cancelPendingUpdate();
        }
        this.svgElement.style.cursor = enabled ? (this.cursorBeforeLock || 'grab') : 'not-allowed';
        if (enabled) this.cursorBeforeLock = '';
    }

    setZoomEnabled(enabled: boolean): void {
        this.zoomEnabled = enabled;
        if (!this.interactionsEnabled) {
            this.svgElement.style.cursor = enabled ? 'default' : 'not-allowed';
        }
    }

    setTransform(newTransform: Partial<PanZoomTransform> & Pick<PanZoomTransform, 'k'>): void {
        if (!newTransform || !Number.isFinite(newTransform.k)) {
            throw new Error('Invalid transform: k must be a finite number');
        }
        this.cancelPendingUpdate();
        this.transformState = {
            k: this.clampZoom(newTransform.k),
            x: Number.isFinite(newTransform.x) ? newTransform.x as number : 0,
            y: Number.isFinite(newTransform.y) ? newTransform.y as number : 0
        };
        this.notifyZoomChange();
    }

    zoomBy(factor: number, centerX?: number, centerY?: number): void {
        if (this.destroyed || !this.zoomEnabled || !Number.isFinite(factor) || factor <= 0) return;
        const center = this.getDefaultCenter();
        const mouseX = centerX ?? center.x;
        const mouseY = centerY ?? center.y;
        const constrainedZoom = this.clampZoom(this.transformState.k * factor);
        if (constrainedZoom === this.transformState.k) return;

        const ratio = constrainedZoom / this.transformState.k;
        this.transformState = {
            k: constrainedZoom,
            x: mouseX - (mouseX - this.transformState.x) * ratio,
            y: mouseY - (mouseY - this.transformState.y) * ratio
        };
        this.cancelPendingUpdate();
        this.notifyZoomChange();
    }

    zoomIn(centerX?: number, centerY?: number): void {
        this.zoomBy(ZOOM.WHEEL_FACTOR, centerX, centerY);
    }

    zoomOut(centerX?: number, centerY?: number): void {
        this.zoomBy(1 / ZOOM.WHEEL_FACTOR, centerX, centerY);
    }

    panBy(deltaX: number, deltaY: number): void {
        if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
        this.transformState = {
            k: this.transformState.k,
            x: this.transformState.x + deltaX,
            y: this.transformState.y + deltaY
        };
        this.notifyZoomChange();
    }

    fitArea(area: { min: { x: number; y: number }; width: number; height: number }, viewport?: { width: number; height: number }, padding = 0.1): void {
        if (!area || !Number.isFinite(area.width) || !Number.isFinite(area.height) || area.width <= 0 || area.height <= 0) return;
        if (!Number.isFinite(padding) || padding < 0 || padding > 1) return;
        const viewportSize = viewport ?? this.getViewportSize();
        if (viewportSize.width <= 0 || viewportSize.height <= 0) return;

        const paddedWidth = area.width * (1 + padding * 2);
        const paddedHeight = area.height * (1 + padding * 2);
        const paddedMinX = area.min.x - area.width * padding;
        const paddedMinY = area.min.y - area.height * padding;
        const zoom = this.clampZoom(Math.min(viewportSize.width / paddedWidth, viewportSize.height / paddedHeight));
        const centerX = paddedMinX + paddedWidth / 2;
        const centerY = paddedMinY + paddedHeight / 2;
        const panX = viewportSize.width / 2 - centerX * zoom;
        const panY = viewportSize.height / 2 - centerY * zoom;
        this.setTransform({ k: zoom, x: panX, y: panY });
    }

    fitPoints(points: Array<{ x: number; y: number }>, viewport?: { width: number; height: number }, padding = 0.1): void {
        const finitePoints = points.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
        if (finitePoints.length === 0) return;
        const minX = Math.min(...finitePoints.map(point => point.x));
        const maxX = Math.max(...finitePoints.map(point => point.x));
        const minY = Math.min(...finitePoints.map(point => point.y));
        const maxY = Math.max(...finitePoints.map(point => point.y));
        const width = Math.max(maxX - minX, 40);
        const height = Math.max(maxY - minY, 40);
        this.fitArea({
            min: {
                x: (minX + maxX - width) / 2,
                y: (minY + maxY - height) / 2
            },
            width,
            height
        }, viewport, padding);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.cancelPendingUpdate();
        this.svgElement.removeEventListener('wheel', this.handleWheel);
        this.svgElement.removeEventListener('mousedown', this.handleMouseDown);
        document.removeEventListener('mousemove', this.handleMouseMove);
        document.removeEventListener('mouseup', this.handleMouseUp);
        this.svgElement.style.cursor = '';
        this.callbacks.length = 0;
    }
}

export function createZoomHandler(svgElement: SVGElement, zoomStore: ZoomStore, options: ZoomHandlerOptions = {}): ZoomHandlerApi {
    return new ZoomHandler(svgElement, zoomStore, options);
}

export default ZoomHandler;
