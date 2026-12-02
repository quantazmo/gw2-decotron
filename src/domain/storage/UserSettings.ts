import { IStorageObject } from "./IStorageObject";

const VALID_THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof VALID_THEMES)[number];

const VALID_ANGLE_UNITS = ['degrees', 'radians'] as const;
export type AngleUnit = (typeof VALID_ANGLE_UNITS)[number];

const VALID_DECORATION_DISPLAY_MODES = ['small', 'large', 'icon'] as const;
export type DecorationDisplayMode = (typeof VALID_DECORATION_DISPLAY_MODES)[number];

/**
 * Represents the user settings that are persisted in localStorage.
 */
export class UserSettings implements IStorageObject {
    apiKey: string;
    theme: Theme;
    angleUnit: AngleUnit;
    decorationDisplayMode: DecorationDisplayMode;

    static readonly STORAGE_KEY: string = 'gw2-decotron-settings';
    static readonly DEFAULT_VALUE: Readonly<Partial<UserSettings>> = Object.freeze({
        apiKey: '',
        theme: 'system',
        angleUnit: 'degrees',
        decorationDisplayMode: 'small'
    } as Partial<UserSettings>);

    constructor(input?: Partial<UserSettings>) {
        this.apiKey = input?.apiKey ? input.apiKey.toString() : UserSettings.DEFAULT_VALUE.apiKey!;
        this.theme = input?.theme && VALID_THEMES.includes(input.theme) ? input.theme : UserSettings.DEFAULT_VALUE.theme!;
        this.angleUnit = input?.angleUnit && VALID_ANGLE_UNITS.includes(input.angleUnit) ? input.angleUnit : UserSettings.DEFAULT_VALUE.angleUnit!;
        this.decorationDisplayMode = input?.decorationDisplayMode && VALID_DECORATION_DISPLAY_MODES.includes(input.decorationDisplayMode) ? input.decorationDisplayMode : UserSettings.DEFAULT_VALUE.decorationDisplayMode!;
    }

    get STORAGE_KEY(): string {
        return UserSettings.STORAGE_KEY;
    }

    get DEFAULT_VALUE(): Readonly<Partial<UserSettings>> {
        return UserSettings.DEFAULT_VALUE;
    }
}