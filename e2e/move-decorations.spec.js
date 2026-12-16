/**
 * E2E Tests: Move Decorations to Another Layer
 *
 * Covers:
 * - Select decorations in Layer 1 and drag to Layer 2 in Layer Panel → decorations moved
 * - Right-click selected decoration → context menu "Move to Layer" submenu → click target layer → moved
 * - Ctrl+2 keyboard shortcut → moved to 2nd layer
 * - Ctrl+Z after move → decorations return to original layer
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

async function loadTwoLayers(page) {
    await loadLayout(page);
    // Click "Add Layer" to create a second layer
    await page.locator('#add-layer-btn').click();
    // Wait for two layers to appear
    await expect(page.locator('#layers-list .layer-item')).toHaveCount(2, { timeout: 10_000 });
}

test.describe('Move Decorations', () => {

    test('dragging a decoration from the list to another layer moves it', async ({ page }) => {
        await loadTwoLayers(page);

        const source = page.locator('.decoration-list__item').first();
        await expect(source).toBeVisible();
        const decorationId = await source.getAttribute('data-decoration-id');
        const sourceLayerId = await source.getAttribute('data-layer-id');
        expect(decorationId).toBeTruthy();
        expect(sourceLayerId).toBeTruthy();

        const layerItems = page.locator('#layers-list .layer-item');
        const secondLayer = layerItems.nth(1);
        await expect(secondLayer).toBeVisible();
        const targetLayerId = await secondLayer.getAttribute('data-layer-id');
        expect(targetLayerId).toBeTruthy();
        expect(targetLayerId).not.toBe(sourceLayerId);

        await source.dragTo(secondLayer);

        const movedDecoration = page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id="${decorationId}"]`
        );
        await expect(movedDecoration).toHaveCount(1, { timeout: 5_000 });
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${sourceLayerId}"] [data-decoration-id="${decorationId}"]`
        )).toHaveCount(0);
    });

    test('right-click on selected decoration shows context menu', async ({ page }) => {
        await loadTwoLayers(page);

        const circles = page.locator('svg .decorations [data-decoration-id]');
        await expect(circles.first()).toBeVisible({ timeout: 5_000 });

        // Select a decoration
        await circles.first().evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
        await expect(page.locator('svg .decorations .selected-decoration')).toHaveCount(1);

        // Right-click to open context menu (force to bypass SVG circle overlap interception)
        await circles.first().click({ button: 'right', force: true });

        // Verify context menu appears (use :not(.context-menu--submenu) to exclude submenu)
        const contextMenu = page.locator('.context-menu:not(.context-menu--submenu)');
        await expect(contextMenu).toBeVisible({ timeout: 3_000 });

        // Verify "Move to Layer" item exists
        const moveItem = contextMenu.locator('[role="menuitem"]', { hasText: 'Move to Layer' });
        await expect(moveItem).toBeVisible();

        // Verify "Delete" item exists
        const deleteItem = contextMenu.locator('[role="menuitem"]', { hasText: 'Delete' });
        await expect(deleteItem).toBeVisible();
    });

    test('context menu "Move to Layer" submenu shows available layers', async ({ page }) => {
        await loadTwoLayers(page);

        const circles = page.locator('svg .decorations [data-decoration-id]');
        await expect(circles.first()).toBeVisible({ timeout: 5_000 });

        // Select and right-click (force to bypass SVG circle overlap interception)
        await circles.first().evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
        await circles.first().click({ button: 'right', force: true });

        // Hover over "Move to Layer" to open submenu
        const moveItem = page.locator('.context-menu:not(.context-menu--submenu) [role="menuitem"].has-submenu', { hasText: 'Move to Layer' });
        await moveItem.hover();

        // Submenu should appear
        const submenu = page.locator('.context-menu--submenu');
        await expect(submenu).toBeVisible({ timeout: 3_000 });
    });

    test('map context menu copies a decoration to an existing layer', async ({ page }) => {
        await loadTwoLayers(page);

        const layers = page.locator('#layers-list .layer-item');
        const targetLayer = layers.nth(1);
        const targetLayerId = await targetLayer.getAttribute('data-layer-id');
        const targetLayerName = await targetLayer.locator('.layer-name').textContent();
        const source = page.locator('#map-container svg .decorations [data-decoration-id]').first();
        const sourceId = await source.getAttribute('data-decoration-id');
        expect(sourceId).toBeTruthy();

        const targetDecorations = page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id]`
        );
        const targetCountBefore = await targetDecorations.count();

        await source.evaluate(element => {
            element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
        });
        const contextMenu = page.locator('.context-menu:not(.context-menu--submenu)');
        await expect(contextMenu).toBeVisible({ timeout: 3_000 });
        await contextMenu.getByRole('menuitem', { name: 'Copy to' }).hover();

        const submenu = page.locator('.context-menu--submenu');
        await expect(submenu).toBeVisible({ timeout: 3_000 });
        await submenu.getByRole('menuitem', { name: targetLayerName.trim(), exact: true }).click();

        await expect(targetDecorations).toHaveCount(targetCountBefore + 1, { timeout: 5_000 });
        await expect(page.locator(`#map-container svg .decorations [data-decoration-id="${sourceId}"]`))
            .toHaveCount(1);
    });

    test('decoration-list context menu copies to a new layer', async ({ page }) => {
        await loadTwoLayers(page);

        const layers = page.locator('#layers-list .layer-item');
        const layerCountBefore = await layers.count();
        const source = page.locator('.decoration-list__item').first();
        await expect(source).toBeVisible();
        const sourceId = await source.getAttribute('data-decoration-id');

        await source.click({ button: 'right' });
        const contextMenu = page.locator('.context-menu:not(.context-menu--submenu)');
        await expect(contextMenu).toBeVisible({ timeout: 3_000 });
        await contextMenu.getByRole('menuitem', { name: 'Copy to' }).hover();

        const submenu = page.locator('.context-menu--submenu');
        await expect(submenu).toBeVisible({ timeout: 3_000 });
        await submenu.getByRole('menuitem', { name: 'New Layer', exact: true }).click();

        await expect(layers).toHaveCount(layerCountBefore + 1, { timeout: 5_000 });
        const newLayerId = await layers.last().getAttribute('data-layer-id');
        const copiedDecorations = page.locator(
            `#map-container svg .decorations [data-layer-id="${newLayerId}"] [data-decoration-id]`
        );
        await expect(copiedDecorations).toHaveCount(1, { timeout: 5_000 });
        await expect(copiedDecorations.first()).not.toHaveAttribute('data-decoration-id', sourceId);
        await expect(page.locator(`#map-container svg .decorations [data-decoration-id="${sourceId}"]`))
            .toHaveCount(1);
    });

    test('map context menu moves a decoration to an existing layer', async ({ page }) => {
        await loadTwoLayers(page);

        const source = page.locator('#map-container svg .decorations [data-decoration-id]').first();
        await expect(source).toBeVisible();
        const sourceId = await source.getAttribute('data-decoration-id');
        const sourceLayerId = await source.evaluate(element =>
            element.closest('[data-layer-id]')?.getAttribute('data-layer-id')
        );
        const targetLayer = page.locator('#layers-list .layer-item').nth(1);
        const targetLayerId = await targetLayer.getAttribute('data-layer-id');
        const targetLayerName = await targetLayer.locator('.layer-name').textContent();
        expect(sourceId).toBeTruthy();
        expect(sourceLayerId).toBeTruthy();
        expect(targetLayerId).toBeTruthy();
        expect(targetLayerId).not.toBe(sourceLayerId);

        await source.evaluate(element => {
            element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
        });
        const contextMenu = page.locator('.context-menu:not(.context-menu--submenu)');
        await expect(contextMenu).toBeVisible({ timeout: 3_000 });
        await contextMenu.getByRole('menuitem', { name: 'Move to Layer' }).hover();

        const submenu = page.locator('.context-menu--submenu');
        await expect(submenu).toBeVisible({ timeout: 3_000 });
        await submenu.getByRole('menuitem', { name: targetLayerName.trim(), exact: true }).click();

        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(1, { timeout: 5_000 });
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${sourceLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(0);
    });

    test('decoration-list context menu moves selected decorations to a new layer', async ({ page }) => {
        await loadTwoLayers(page);

        const layers = page.locator('#layers-list .layer-item');
        const layerCountBefore = await layers.count();
        const source = page.locator('.decoration-list__item').first();
        await expect(source).toBeVisible();
        const sourceId = await source.getAttribute('data-decoration-id');
        const sourceLayerId = await source.getAttribute('data-layer-id');

        await source.click({ button: 'right' });
        const contextMenu = page.locator('.context-menu:not(.context-menu--submenu)');
        await expect(contextMenu).toBeVisible({ timeout: 3_000 });
        await contextMenu.getByRole('menuitem', { name: 'Move to Layer' }).hover();

        const submenu = page.locator('.context-menu--submenu');
        await expect(submenu).toBeVisible({ timeout: 3_000 });
        await submenu.getByRole('menuitem', { name: 'New Layer', exact: true }).click();

        await expect(layers).toHaveCount(layerCountBefore + 1, { timeout: 5_000 });
        const newLayerId = await layers.last().getAttribute('data-layer-id');
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${newLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(1, { timeout: 5_000 });
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${sourceLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(0);
    });

    test('Escape closes context menu', async ({ page }) => {
        await loadTwoLayers(page);

        const circles = page.locator('svg .decorations [data-decoration-id]');
        await expect(circles.first()).toBeVisible({ timeout: 5_000 });

        // Select and right-click (force to bypass SVG circle overlap interception)
        await circles.first().evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
        await circles.first().click({ button: 'right', force: true });

        const contextMenu = page.locator('.context-menu:not(.context-menu--submenu)');
        await expect(contextMenu).toBeVisible({ timeout: 3_000 });

        // Press Escape
        await page.keyboard.press('Escape');
        await expect(contextMenu).not.toBeVisible({ timeout: 3_000 });
    });

    test('Ctrl+2 moves a selected decoration and Ctrl+Z/Ctrl+Y restore it', async ({ page }) => {
        await loadTwoLayers(page);

        const source = page.locator('.decoration-list__item').first();
        await expect(source).toBeVisible();
        const sourceId = await source.getAttribute('data-decoration-id');
        const sourceLayerId = await source.getAttribute('data-layer-id');
        await source.click();

        const targetLayer = page.locator('#layers-list .layer-item').nth(1);
        const targetLayerId = await targetLayer.getAttribute('data-layer-id');
        expect(sourceId).toBeTruthy();
        expect(targetLayerId).toBeTruthy();

        await page.keyboard.press('Control+2');
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(1, { timeout: 5_000 });
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${sourceLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(0);

        await page.keyboard.press('Control+z');
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${sourceLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(1, { timeout: 5_000 });
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(0);

        await page.keyboard.press('Control+y');
        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(1, { timeout: 5_000 });
    });

    test('move mode keeps originals in place and drags a center marker preview', async ({ page }) => {
        await loadLayout(page);

        const decoration = page.locator('#map-container svg .decorations [data-decoration-id]:visible').first();
        await expect(decoration).toBeVisible({ timeout: 5_000 });
        await decoration.evaluate(element => element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
        await expect(page.locator('#map-container svg .decorations .selected-decoration')).toHaveCount(1);
        const selectedDecoration = page.locator('#map-container svg .decorations .selected-decoration').first();
        const decorationId = await selectedDecoration.getAttribute('data-decoration-id');

        await page.locator('[data-action="ribbon-move-selected"]').click();
        const marker = page.locator('.move-selected-center-marker');
        await expect(marker).toHaveCount(1);
        const preview = page.locator(`.move-selected-previews [data-preview-source-id="${decorationId}"]`);
        await expect(preview).toHaveCount(1);
        const originalPosition = {
            x: await selectedDecoration.getAttribute('cx'),
            y: await selectedDecoration.getAttribute('cy')
        };
        const markerBox = await marker.boundingBox();
        expect(markerBox).not.toBeNull();

        await page.mouse.move(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(markerBox.x + markerBox.width / 2 + 40, markerBox.y + markerBox.height / 2 + 25, { steps: 3 });
        await page.mouse.up();

        await expect(preview).toHaveCount(1);
        await expect(selectedDecoration).toHaveAttribute('cx', originalPosition.x);
        await expect(selectedDecoration).toHaveAttribute('cy', originalPosition.y);
        await expect(preview).not.toHaveAttribute('cx', originalPosition.x);
        await expect(preview).not.toHaveAttribute('cy', originalPosition.y);

        const offsetInputs = page.locator('.move-position-input');
        const offsetBeforeNavigation = await Promise.all([
            offsetInputs.nth(0).inputValue(),
            offsetInputs.nth(1).inputValue()
        ]);
        const separationBeforeZoom = Math.abs(
            Number(await preview.getAttribute('cx')) - Number(await selectedDecoration.getAttribute('cx'))
        );
        const zoomIn = page.locator('[data-action="ribbon-zoom-in"]');
        await expect(zoomIn).toBeEnabled();
        await zoomIn.click();
        await expect.poll(async () => Math.abs(
            Number(await preview.getAttribute('cx')) - Number(await selectedDecoration.getAttribute('cx'))
        )).toBeGreaterThan(separationBeforeZoom);

        const svgBox = await page.locator('#map-container svg').boundingBox();
        const originalXAfterZoom = await selectedDecoration.getAttribute('cx');
        await page.mouse.move(svgBox.x + svgBox.width - 30, svgBox.y + svgBox.height - 30);
        await page.mouse.down();
        await page.mouse.move(svgBox.x + svgBox.width - 60, svgBox.y + svgBox.height - 60, { steps: 2 });
        await page.mouse.up();
        await expect.poll(() => selectedDecoration.getAttribute('cx')).not.toBe(originalXAfterZoom);
        await expect(offsetInputs.nth(0)).toHaveValue(offsetBeforeNavigation[0]);
        await expect(offsetInputs.nth(1)).toHaveValue(offsetBeforeNavigation[1]);
    });

    test('move mode cancel restores the selected decorations', async ({ page }) => {
        await loadLayout(page);

        const decoration = page.locator('#map-container svg .decorations [data-decoration-id]:visible').first();
        await expect(decoration).toBeVisible({ timeout: 5_000 });
        await decoration.evaluate(element =>
            element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        );
        await expect(page.locator('#map-container svg .decorations .selected-decoration')).toHaveCount(1);
        const originalId = await page.locator('#map-container svg .decorations .selected-decoration')
            .first().getAttribute('data-decoration-id');
        const selectedDecoration = page.locator(
            `#map-container svg .decorations [data-decoration-id="${originalId}"]`
        );
        await page.locator('[data-action="ribbon-move-selected"]').click();
        await expect(page.locator('.move-selected-center-marker')).toHaveCount(1);
        const positionBeforePreviewChange = {
            cx: await selectedDecoration.getAttribute('cx'),
            cy: await selectedDecoration.getAttribute('cy')
        };
        const xInput = page.locator('.move-position-input[data-axis="x"]');
        await xInput.fill('25');
        await expect(page.locator(`.move-selected-previews [data-preview-source-id="${originalId}"]`))
            .not.toHaveAttribute('cx', positionBeforePreviewChange.cx);

        await page.locator('.create-panel-cancel').click();
        await expect(page.locator('.move-selected-center-marker')).toHaveCount(0);
        await expect(selectedDecoration).toHaveAttribute('cx', positionBeforePreviewChange.cx);
        await expect(selectedDecoration).toHaveAttribute('cy', positionBeforePreviewChange.cy);
    });

    test('move mode can copy selected decorations to another layer', async ({ page }) => {
        await loadTwoLayers(page);

        const source = page.locator('.decoration-list__item').first();
        await expect(source).toBeVisible();
        const sourceId = await source.getAttribute('data-decoration-id');
        const sourceLayerId = await source.getAttribute('data-layer-id');
        await source.click();

        const targetLayer = page.locator('#layers-list .layer-item').nth(1);
        const targetLayerId = await targetLayer.getAttribute('data-layer-id');
        const targetCountBefore = await page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id]`
        ).count();

        await page.locator('[data-action="ribbon-move-selected"]').click();
        await expect(page.locator(`.move-selected-previews [data-preview-source-id="${sourceId}"]`)).toHaveCount(1);
        await page.locator('.move-as-copy-input').check();
        await page.locator('.move-copy-target-select').selectOption(targetLayerId);
        await page.locator('.move-position-input[data-axis="x"]').fill('25');
        await page.locator('.move-position-input[data-axis="y"]').fill('15');
        await page.locator('.move-position-input[data-axis="z"]').fill('0');
        await page.locator('.create-panel-save').click();

        await expect(page.locator(
            `#map-container svg .decorations [data-layer-id="${sourceLayerId}"] [data-decoration-id="${sourceId}"]`
        )).toHaveCount(1, { timeout: 5_000 });
        await expect.poll(() => page.locator(
            `#map-container svg .decorations [data-layer-id="${targetLayerId}"] [data-decoration-id]`
        ).count()).toBe(targetCountBefore + 1);
        await expect(page.locator('.move-selected-center-marker')).toHaveCount(0);
    });
});
