export interface ArcPoint {
    x: number;
    y: number;
}

const TWO_PI = Math.PI * 2;
const ANGLE_EPSILON = 1e-6;

export function projectToPerpendicularBisector(point: ArcPoint, start: ArcPoint, end: ArcPoint): ArcPoint {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared < ANGLE_EPSILON * ANGLE_EPSILON) return { ...point };

    const midpointX = (start.x + end.x) / 2;
    const midpointY = (start.y + end.y) / 2;
    const normalOffset = ((point.x - midpointX) * -dy + (point.y - midpointY) * dx) / lengthSquared;
    return {
        x: midpointX - dy * normalOffset,
        y: midpointY + dx * normalOffset
    };
}

export function normalizeAngle(angle: number): number {
    return ((angle + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
}

export function inferArcCenter(start: ArcPoint, end: ArcPoint, rotationDelta: number): ArcPoint | null {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const chordLength = Math.hypot(dx, dy);
    const angle = normalizeAngle(rotationDelta);
    if (chordLength < ANGLE_EPSILON || Math.abs(angle) < ANGLE_EPSILON) return null;

    const offset = chordLength / (2 * Math.tan(angle / 2));
    return {
        x: (start.x + end.x) / 2 - (dy / chordLength) * offset,
        y: (start.y + end.y) / 2 + (dx / chordLength) * offset
    };
}

export function getArcSweep(start: ArcPoint, end: ArcPoint, center: ArcPoint, direction: number): number {
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const endAngle = Math.atan2(end.y - center.y, end.x - center.x);
    const delta = normalizeAngle(endAngle - startAngle);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const centerSide = dx * (center.y - (start.y + end.y) / 2) - dy * (center.x - (start.x + end.x) / 2);
    const sideTolerance = ANGLE_EPSILON * Math.hypot(dx, dy);
    const sweepDirection = Math.abs(centerSide) > sideTolerance && direction !== 0
        ? Math.sign(centerSide) * Math.abs(direction)
        : direction;
    if (sweepDirection > 0 && delta < 0) return delta + TWO_PI;
    if (sweepDirection < 0 && delta > 0) return delta - TWO_PI;
    return delta;
}

export function getArcPoint(center: ArcPoint, radius: number, angle: number): ArcPoint {
    return {
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius
    };
}

export function getExtendedArcPoint(
    start: ArcPoint,
    end: ArcPoint,
    center: ArcPoint,
    direction: number,
    step: number
): ArcPoint {
    const startRadius = Math.hypot(start.x - center.x, start.y - center.y);
    const endRadius = Math.hypot(end.x - center.x, end.y - center.y);
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const sweep = getArcSweep(start, end, center, direction);
    const radius = Math.abs(startRadius + (endRadius - startRadius) * step);
    return getArcPoint(center, radius, startAngle + sweep * step);
}

export function sampleArcPoints(
    start: ArcPoint,
    end: ArcPoint,
    center: ArcPoint,
    direction: number,
    minimumSegments = 16
): ArcPoint[] {
    const startRadius = Math.hypot(start.x - center.x, start.y - center.y);
    const endRadius = Math.hypot(end.x - center.x, end.y - center.y);
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const sweep = getArcSweep(start, end, center, direction);
    const segments = Math.max(minimumSegments, Math.ceil(Math.abs(sweep) / (Math.PI / 16)));
    return Array.from({ length: segments + 1 }, (_, index) => {
        const fraction = index / segments;
        const radius = startRadius + (endRadius - startRadius) * fraction;
        return getArcPoint(center, radius, startAngle + sweep * fraction);
    });
}

export function getDefaultArcCenter(start: ArcPoint, end: ArcPoint): ArcPoint {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const chordLength = Math.hypot(dx, dy);
    if (chordLength < ANGLE_EPSILON) return { ...start };
    return {
        x: (start.x + end.x) / 2 - dy / 2,
        y: (start.y + end.y) / 2 + dx / 2
    };
}
