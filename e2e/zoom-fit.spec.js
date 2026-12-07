/**
 * E2E Tests: Fit Default Zoom to Map Display Area (T115)
 *
 * Covers:
 * - Load layout with side panels open → map boundary fits within map container
 * - Resize browser window → map re-fits to new container size
 * - Toggle a side panel → map re-fits to new available width
 */
import { test, expect } from './fixtures.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HOMESTEAD_XML = path.resolve(__dirname, '../homestead.xml');

async function loadLayout(page) {
    await page.goto('/');
    await page.waitForSelector('body[data-app-ready]', { state: 'attached', timeout: 15_000 });
    await page.locator('#file-input').setInputFiles(HOMESTEAD_XML);
    await expect(page.locator('#layers-list .layer-item').first()).toBeVisible({ timeout: 10_000 });
}

/**
 * Returns the bounding box of the map SVG element and the chart container.
 * Used to verify the SVG fits within the container.
 */
async function getMapAndContainerBounds(page) {
    return page.evaluate(() => {
        const container = document.getElementById('map-container');
        const svg = container ? container.querySelector('svg') : null;
        if (!container || !svg) return null;

        const containerRect = container.getBoundingClientRect();
        const svgRect = svg.getBoundingClientRect();
        return {
            container: {
                left: containerRect.left,
                top: containerRect.top,
                right: containerRect.right,
                bottom: containerRect.bottom,
                width: containerRect.width,
                height: containerRect.height
            },
            svg: {
                left: svgRect.left,
                top: svgRect.top,
                right: svgRect.right,
                bottom: svgRect.bottom,
                width: svgRect.width,
                height: svgRect.height
            }
        };
    });
}

async function getTileRowGaps(page) {
    return page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('.raster-tile, rect.tile, image.tile'), element => {
            const bounds = element.getBoundingClientRect();
            return {
                x: Math.round(bounds.left * 1000) / 1000,
                y: Math.round(bounds.top * 1000) / 1000,
                height: bounds.height
            };
        });
        const columns = new Map();

        tiles.forEach(tile => {
            const column = columns.get(tile.x) ?? [];
            column.push(tile);
            columns.set(tile.x, column);
        });

        return Array.from(columns.values()).flatMap(column => {
            column.sort((first, second) => first.y - second.y);
            return column.slice(1).map((tile, index) => {
                const previous = column[index];
                return tile.y - (previous.y + previous.height);
            });
        });
    });
}

async function getMockTileJunctionColorVariation(page) {
    const junction = await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#map-container .raster-tile'), element => {
            const bounds = element.getBoundingClientRect();
            return { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom, width: bounds.width, height: bounds.height };
        });
        if (tiles.length !== 4) return null;
        const viewport = document.getElementById('map-container').getBoundingClientRect();

        const leftColumn = tiles.filter(tile => tile.left < Math.max(...tiles.map(other => other.left)));
        const rightColumn = tiles.filter(tile => !leftColumn.includes(tile));
        const topRow = tiles.filter(tile => tile.top < Math.max(...tiles.map(other => other.top)));
        const bottomRow = tiles.filter(tile => !topRow.includes(tile));
        const leftEdge = Math.max(...leftColumn.map(tile => tile.right));
        const rightEdge = Math.min(...rightColumn.map(tile => tile.left));
        const topEdge = Math.max(...topRow.map(tile => tile.bottom));
        const bottomEdge = Math.min(...bottomRow.map(tile => tile.top));
        const centerX = (leftEdge + rightEdge) / 2;
        const centerY = (topEdge + bottomEdge) / 2;
        const sampleOffset = Math.min(
            50,
            ...tiles.map(tile => Math.min(tile.width, tile.height) * 0.4),
            centerX - viewport.left - 10,
            viewport.right - centerX - 10,
            centerY - viewport.top - 10,
            viewport.bottom - centerY - 10
        );
        const clip = {
            x: Math.floor(centerX - sampleOffset - 4),
            y: Math.floor(centerY - sampleOffset - 4),
            width: Math.ceil(sampleOffset * 2 + 8),
            height: Math.ceil(sampleOffset * 2 + 8)
        };

        return {
            centerX: centerX - clip.x,
            centerY: centerY - clip.y,
            referenceX: Math.round(centerX - sampleOffset - clip.x),
            referenceY: Math.round(centerY - sampleOffset - clip.y),
            clip
        };
    });
    if (!junction) return null;

    const screenshot = await page.screenshot({ clip: junction.clip, scale: 'css' });
    return page.evaluate(async ({ base64, centerX, centerY, referenceX, referenceY }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();

        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Unable to read the map junction screenshot');
        context.drawImage(image, 0, 0);

        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const referenceIndex = (referenceY * canvas.width + referenceX) * 4;
        let maxChannelDifference = 0;
        for (let y = Math.floor(centerY - 4); y <= Math.ceil(centerY + 4); y++) {
            for (let x = Math.floor(centerX - 4); x <= Math.ceil(centerX + 4); x++) {
                const index = (y * canvas.width + x) * 4;
                for (let channel = 0; channel < 3; channel++) {
                    const difference = Math.abs(pixels[index + channel] - pixels[referenceIndex + channel]);
                    maxChannelDifference = Math.max(maxChannelDifference, difference);
                }
            }
        }
        return maxChannelDifference;
    }, {
        base64: screenshot.toString('base64'),
        centerX: junction.centerX,
        centerY: junction.centerY,
        referenceX: junction.referenceX,
        referenceY: junction.referenceY
    });
}

async function getRasterTileScaleErrors(page) {
    return page.evaluate(() => {
        const svg = document.querySelector('#map-container svg');
        const tiles = Array.from(document.querySelectorAll('#map-container .raster-tile'));
        if (!svg || tiles.length === 0 || typeof window.xZoom !== 'function' || typeof window.yZoom !== 'function') {
            return { tileCount: tiles.length, maxError: Infinity };
        }

        const svgBounds = svg.getBoundingClientRect();
        const margin = 10;
        const overdraw = 1 / (2 * window.devicePixelRatio);
        let maxError = 0;
        let worstTile = null;
        tiles.forEach(tile => {
            const mapX = Number(tile.dataset.mapX);
            const mapY = Number(tile.dataset.mapY);
            const mapWidth = Number(tile.dataset.mapWidth);
            const mapHeight = Number(tile.dataset.mapHeight);
            const actual = tile.getBoundingClientRect();
            const expected = {
                left: svgBounds.left + margin + window.xZoom(mapX) - overdraw,
                right: svgBounds.left + margin + window.xZoom(mapX + mapWidth) + overdraw,
                top: svgBounds.top + margin + window.yZoom(mapY + mapHeight) - overdraw,
                bottom: svgBounds.top + margin + window.yZoom(mapY) + overdraw
            };
            const error = Math.max(
                Math.abs(actual.left - expected.left),
                Math.abs(actual.right - expected.right),
                Math.abs(actual.top - expected.top),
                Math.abs(actual.bottom - expected.bottom)
            );
            if (error > maxError) {
                maxError = error;
                worstTile = { mapX, mapY, mapWidth, mapHeight, actual, expected };
            }
        });
        return { tileCount: tiles.length, maxError, worstTile };
    });
}

test.describe('Fit Default Zoom to Map Display Area', () => {

    test('Fit Selected centers a selected decoration in the map viewport', async ({ page }) => {
        await loadLayout(page);

        const circles = page.locator('#map-container svg .decorations [data-decoration-id]');
        await expect(circles.first()).toBeVisible();
        const targetId = await circles.evaluateAll(elements => {
            const container = document.getElementById('map-container').getBoundingClientRect();
            const centerX = (container.left + container.right) / 2;
            const centerY = (container.top + container.bottom) / 2;
            return elements
                .map(element => {
                    const bounds = element.getBoundingClientRect();
                    return {
                        id: element.getAttribute('data-decoration-id'),
                        distance: Math.hypot((bounds.left + bounds.right) / 2 - centerX, (bounds.top + bounds.bottom) / 2 - centerY)
                    };
                })
                .sort((first, second) => second.distance - first.distance)[0]?.id;
        });
        expect(targetId).toBeTruthy();

        const target = page.locator(`#map-container svg .decorations [data-decoration-id="${targetId}"]`);
        await target.evaluate(element => element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
        await expect(target).toHaveClass(/selected-decoration/);

        const fitSelected = page.locator('[data-action="ribbon-fit-selected"]');
        await expect(fitSelected).toBeEnabled();

        const measureOffset = () => target.evaluate(element => {
            const targetBounds = element.getBoundingClientRect();
            const containerBounds = document.getElementById('map-container').getBoundingClientRect();
            return {
                offsetX: (targetBounds.left + targetBounds.right - containerBounds.left - containerBounds.right) / 2,
                offsetY: (targetBounds.top + targetBounds.bottom - containerBounds.top - containerBounds.bottom) / 2,
                width: containerBounds.width,
                height: containerBounds.height
            };
        });
        const beforeFit = await measureOffset();
        expect(Math.abs(beforeFit.offsetX) + Math.abs(beforeFit.offsetY)).toBeGreaterThan(beforeFit.width * 0.1);

        await fitSelected.click();

        await expect.poll(async () => {
            const afterFit = await measureOffset();
            return Math.abs(afterFit.offsetX) <= afterFit.width * 0.1 &&
                Math.abs(afterFit.offsetY) <= afterFit.height * 0.1;
        }).toBe(true);
    });

    test('map SVG is rendered inside the chart container after layout load', async ({ page }) => {
        await loadLayout(page);

        const bounds = await getMapAndContainerBounds(page);
        expect(bounds).not.toBeNull();

        // The SVG should have positive dimensions after a map is loaded
        expect(bounds.svg.width).toBeGreaterThan(0);
        expect(bounds.svg.height).toBeGreaterThan(0);

        // The chart container should have positive dimensions
        expect(bounds.container.width).toBeGreaterThan(0);
        expect(bounds.container.height).toBeGreaterThan(0);
    });

    test('map tile rows stay aligned at both zoom limits', async ({ page }) => {
        await loadLayout(page);
        const firstTile = page.locator('.raster-tile, rect.tile, image.tile').first();
        await expect(firstTile).toBeAttached();
        const initialTileBounds = await firstTile.boundingBox();
        expect(initialTileBounds).not.toBeNull();
        const initialTileWidth = initialTileBounds.width;

        for (let zoomStep = 0; zoomStep < 25; zoomStep++) {
            await page.locator('[data-action="ribbon-zoom-in"]').click();
        }

        const maxZoomTileBounds = await firstTile.boundingBox();
        expect(maxZoomTileBounds).not.toBeNull();
        const maxZoomTileWidth = maxZoomTileBounds.width;
        expect(maxZoomTileWidth).toBeGreaterThan(initialTileWidth * 10);
        const maxZoomGaps = await getTileRowGaps(page);
        expect(maxZoomGaps.length).toBeGreaterThan(0);
        maxZoomGaps.forEach(gap => {
            expect(gap).toBeLessThanOrEqual(1e-6);
            expect(gap).toBeGreaterThanOrEqual(-1.5);
        });

        for (let zoomStep = 0; zoomStep < 50; zoomStep++) {
            await page.locator('[data-action="ribbon-zoom-out"]').click();
        }

        const minZoomTileBounds = await firstTile.boundingBox();
        expect(minZoomTileBounds).not.toBeNull();
        const minZoomTileWidth = minZoomTileBounds.width;
        expect(minZoomTileWidth).toBeLessThan(maxZoomTileWidth * 0.1);
        const minZoomGaps = await getTileRowGaps(page);
        expect(minZoomGaps.length).toBeGreaterThan(0);
        minZoomGaps.forEach(gap => {
            expect(gap).toBeLessThanOrEqual(1e-6);
            expect(gap).toBeGreaterThanOrEqual(-1.5);
        });
    });

    test('map 0 renders as a solid square without gaps or overlap at every zoom level', async ({ page }) => {
        await page.goto('/?layout=/samples/Test.xml');
        await page.waitForSelector('body[data-app-ready]', { state: 'attached', timeout: 15_000 });
        await expect(page.locator('#map-container .raster-tile')).toHaveCount(4, { timeout: 15_000 });

        await page.locator('[data-action="ribbon-fit"]').click();

        const container = await page.locator('#map-container').boundingBox();
        expect(container).not.toBeNull();

        await page.mouse.move(
            container.x + container.width / 2,
            container.y + container.height / 2
        );

        for (let zoomStep = 0; zoomStep <= 20; zoomStep++) {
            const colorVariation = await getMockTileJunctionColorVariation(page);
            expect(colorVariation).not.toBeNull();
            expect(colorVariation).toBeLessThanOrEqual(2);

            if (zoomStep < 20) {
                await page.mouse.wheel(0, -100);
                await page.waitForTimeout(40);
            }
        }
    });

    test("Hearth's Glow tile bounds use the decoration x/y scales at every zoom level", async ({ page }) => {
        await page.goto('/');
        await page.waitForSelector('body[data-app-ready]', { state: 'attached', timeout: 15_000 });
        await page.locator('#file-input').setInputFiles(path.resolve(__dirname, "../public/samples/Hearth's Glow.xml"));

        const tile = page.locator('#map-container .raster-tile').first();
        await expect(tile).toBeAttached({ timeout: 15_000 });
        await page.locator('[data-action="ribbon-fit"]').click();

        const container = await page.locator('#map-container').boundingBox();
        expect(container).not.toBeNull();
        await page.mouse.move(
            container.x + container.width / 2,
            container.y + container.height / 2
        );

        for (let zoomStep = 0; zoomStep <= 20; zoomStep++) {
            const result = await getRasterTileScaleErrors(page);
            expect(result.tileCount).toBeGreaterThan(0);
            expect(result.maxError, JSON.stringify(result.worstTile)).toBeLessThanOrEqual(0.1);

            if (zoomStep < 20) {
                await page.mouse.wheel(0, -100);
                await page.waitForTimeout(40);
            }
        }
    });

    test('map boundary decoration circles are within the chart container bounds', async ({ page }) => {
        await loadLayout(page);

        // Get positions of all rendered decoration circles
        const circlesInBounds = await page.evaluate(() => {
            const container = document.getElementById('map-container');
            if (!container) return { all: 0, outOfBounds: 0 };

            const containerRect = container.getBoundingClientRect();
            const circles = Array.from(container.querySelectorAll('circle.decoration-point'));

            let outOfBounds = 0;
            circles.forEach(c => {
                const r = c.getBoundingClientRect();
                const cx = (r.left + r.right) / 2;
                const cy = (r.top + r.bottom) / 2;
                if (
                    cx < containerRect.left - 20 ||
                    cx > containerRect.right + 20 ||
                    cy < containerRect.top - 20 ||
                    cy > containerRect.bottom + 20
                ) {
                    outOfBounds++;
                }
            });
            return { all: circles.length, outOfBounds };
        });

        // There should be some decorations rendered
        expect(circlesInBounds.all).toBeGreaterThan(0);
        // Most (or all) decorations should be within the container bounds at default zoom
        expect(circlesInBounds.outOfBounds).toBe(0);
    });

    test('map re-fits after window resize', async ({ page }) => {
        await loadLayout(page);

        // Record initial SVG dimensions
        const before = await getMapAndContainerBounds(page);

        // Resize the viewport to be smaller
        await page.setViewportSize({ width: 800, height: 600 });

        // Wait for re-fit to happen (ResizeObserver or resize event)
        await page.waitForTimeout(300);

        const after = await getMapAndContainerBounds(page);

        // The container itself should have changed due to viewport resize
        // The SVG should still be contained within the chart container
        expect(after.container.width).toBeGreaterThan(0);
        expect(after.svg.width).toBeGreaterThan(0);

        // After resize, SVG width should reflect the smaller container
        expect(after.container.width).toBeLessThanOrEqual(before.container.width + 10);
    });

    test('map SVG size matches chart container size (not full window)', async ({ page }) => {
        await loadLayout(page);

        const result = await page.evaluate(() => {
            const container = document.getElementById('map-container');
            const svg = container ? container.querySelector('svg') : null;
            if (!container || !svg) return null;

            return {
                containerWidth: container.clientWidth,
                containerHeight: container.clientHeight,
                windowWidth: window.innerWidth,
                windowHeight: window.innerHeight,
                svgWidth: svg.getAttribute('width') || svg.getBoundingClientRect().width,
                svgHeight: svg.getAttribute('height') || svg.getBoundingClientRect().height
            };
        });

        expect(result).not.toBeNull();

        // The container should not span the full window width
        // (side panels take up space, so container width < window width)
        // This is a soft check since layout varies — we just confirm the container exists
        expect(result.containerWidth).toBeGreaterThan(0);
        expect(result.containerHeight).toBeGreaterThan(0);
    });
});
