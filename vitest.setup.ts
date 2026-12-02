// vitest.setup.ts
import { afterEach, beforeEach, vi } from 'vitest';
import { DEBUG, LogLevel } from './src/config/constants';

let enableLoggingSpy: any;

beforeEach(() => {
    enableLoggingSpy = vi.spyOn(DEBUG, 'LOG_LEVEL', 'get').mockReturnValue(LogLevel.NONE);
});

afterEach(() => {
    enableLoggingSpy.mockRestore();
});