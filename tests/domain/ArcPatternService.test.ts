import { describe, expect, test } from 'vitest';
import { getArcPoint, getArcSweep, getExtendedArcPoint, inferArcCenter, projectToPerpendicularBisector, sampleArcPoints } from '../../src/domain/ArcPatternService.js';

describe('ArcPatternService', () => {
    test('projects a point onto the perpendicular bisector of two decorations', () => {
        const snapped = projectToPerpendicularBisector(
            { x: 8, y: 7 },
            { x: 0, y: 0 },
            { x: 10, y: 0 }
        );

        expect(snapped.x).toBeCloseTo(5);
        expect(snapped.y).toBeCloseTo(7);
    });

    test('leaves the point unchanged when the two decorations overlap', () => {
        const point = { x: 8, y: 7 };

        expect(projectToPerpendicularBisector(point, { x: 2, y: 3 }, { x: 2, y: 3 })).toEqual(point);
    });

    test('infers a center from the chord and rotation difference', () => {
        const center = inferArcCenter({ x: 1, y: 0 }, { x: 0, y: 1 }, Math.PI / 2);

        expect(center?.x).toBeCloseTo(0);
        expect(center?.y).toBeCloseTo(0);
        expect(inferArcCenter({ x: 1, y: 0 }, { x: 0, y: 1 }, 0)).toBeNull();
    });

    test('matches the expected center for the supplied decoration positions and Z rotations', () => {
        const rotationDelta = (248.554707 - 236.601604) * Math.PI / 180;
        const center = inferArcCenter(
            { x: 648.222656, y: -1317.296875 },
            { x: 622.941406, y: -1269.25 },
            -rotationDelta
        );

        expect(center).not.toBeNull();
        if (!center) throw new Error('Expected the rotation difference to infer a center.');
        expect(Math.hypot(center.x - 842.9670752024415, center.y + 1190.8868718058525)).toBeLessThan(35);
    });

    test('samples a curved path along the selected rotation direction', () => {
        const start = { x: 1, y: 0 };
        const end = { x: 0, y: 1 };
        const center = { x: 0, y: 0 };
        const sweep = getArcSweep(start, end, center, 1);
        const midpoint = getArcPoint(center, 1, sweep / 2);
        const samples = sampleArcPoints(start, end, center, 1);

        expect(midpoint.x).toBeCloseTo(Math.SQRT1_2);
        expect(midpoint.y).toBeCloseTo(Math.SQRT1_2);
        expect(samples.length).toBeGreaterThan(2);
        expect(samples[0]).toMatchObject(start);
        expect(samples.at(-1)?.x).toBeCloseTo(end.x);
        expect(samples.at(-1)?.y).toBeCloseTo(end.y);
    });

    test('reverses the sweep when the center crosses the line between the decorations', () => {
        const start = { x: 1, y: 0 };
        const end = { x: 0, y: 1 };
        const preferredDirection = 1;
        const originalSweep = getArcSweep(start, end, { x: 0, y: 0 }, preferredDirection);
        const oppositeSideSweep = getArcSweep(start, end, { x: 1, y: 1 }, preferredDirection);

        expect(originalSweep).toBeCloseTo(Math.PI / 2);
        expect(oppositeSideSweep).toBeCloseTo(-Math.PI / 2);
    });

    test('continues the radial progression without flipping across the center', () => {
        const start = { x: 0, y: 0 };
        const end = { x: 1, y: 0 };
        const center = { x: 1, y: 0.1 };
        const startRadius = Math.hypot(start.x - center.x, start.y - center.y);
        const endRadius = Math.hypot(end.x - center.x, end.y - center.y);
        const throughEnd = getExtendedArcPoint(start, end, center, 1, 1);
        const nextStep = getExtendedArcPoint(start, end, center, 1, 2);
        const reflectedRadius = Math.abs(startRadius + (endRadius - startRadius) * 2);

        expect(throughEnd.x).toBeCloseTo(end.x);
        expect(throughEnd.y).toBeCloseTo(end.y);
        expect(Math.hypot(nextStep.x - center.x, nextStep.y - center.y)).toBeCloseTo(reflectedRadius);
        expect(reflectedRadius).not.toBeCloseTo(endRadius);
        expect(nextStep.x).toBeGreaterThan(center.x);
    });
});
