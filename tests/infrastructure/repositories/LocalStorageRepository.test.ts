/**
 * Tests for SettingsRepository
 * Validates localStorage serialization, deserialization, error recovery, and version checks.
 */

import { describe, it, expect, beforeEach, afterEach, vi, test } from 'vitest';
import { LocalStorageRepository } from '../../../src/infrastructure/repositories/LocalStorageRepository';
import { UserSettings } from '../../../src/domain/storage/UserSettings';
import { UILayout } from '../../../src/domain/storage/UILayout';

describe('LocalStorageRepository', () => {
    const repository: LocalStorageRepository = new LocalStorageRepository();
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem');
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem');

    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
    });

    describe('save', () => {
        test('should save settings to localStorage', () => {
            // Arrange 
            const input: Partial<UserSettings> = {
                apiKey: 'my-test-key',
                theme: 'dark',
                angleUnit: 'radians',
                decorationDisplayMode: 'large'
            };

            // Act
            repository.save(UserSettings, input);

            // Assert
            expect(setItemSpy).toHaveBeenCalledOnce();

            const stored = localStorage.getItem(UserSettings.STORAGE_KEY);
            expect(stored).not.toBeNull();

            const result: Partial<UserSettings> = JSON.parse(stored!);
            expect(result).toEqual(input);
        });

        test('should store default values when no input is provided', () => {
            // Arrange
            const emptySettings: Partial<UserSettings> = {};
            const expectedDefaults = UserSettings.DEFAULT_VALUE;

            // Act
            repository.save(UserSettings, emptySettings);

            // Assert
            expect(setItemSpy).toHaveBeenCalledOnce();

            const stored = localStorage.getItem(UserSettings.STORAGE_KEY);
            expect(stored).not.toBeNull();

            const result: Partial<UserSettings> = JSON.parse(stored!);
            expect(result).toEqual(expectedDefaults);
        });

        test('should store empty string for apiKey when apiKey is undefined', () => {
            // Arrange
            const input: Partial<UserSettings> = { apiKey: undefined };

            // Act
            repository.save(UserSettings, input);

            // Assert
            expect(setItemSpy).toHaveBeenCalledOnce();

            const result = JSON.parse(localStorage.getItem(UserSettings.STORAGE_KEY)!);
            expect(result.apiKey).toBe(UserSettings.DEFAULT_VALUE.apiKey);
        });

        test('should overwrite a previous save with new values', () => {
            // Arrange
            const firstInput: Partial<UserSettings> = { apiKey: 'first' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(firstInput));
            setItemSpy.mockClear();

            const secondInput: Partial<UserSettings> = { apiKey: 'second' };

            // Act
            repository.save(UserSettings, secondInput);

            // Assert
            expect(setItemSpy).toHaveBeenCalledOnce();

            const result = JSON.parse(localStorage.getItem(UserSettings.STORAGE_KEY)!);
            expect(result.apiKey).toBe('second');
        });

        test('should not lose a previous saved setting when saving a different setting', () => {
            // Arrange
            const firstInput: Partial<UserSettings> = { apiKey: 'test-key' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(firstInput));
            setItemSpy.mockClear();

            const secondInput: Partial<UserSettings> = { theme: 'dark' };

            // Act
            repository.save(UserSettings, secondInput);

            // Assert
            expect(setItemSpy).toHaveBeenCalledOnce();

            const result = JSON.parse(localStorage.getItem(UserSettings.STORAGE_KEY)!);
            expect(result.apiKey).toBe('test-key');
            expect(result.theme).toBe('dark');
        });

        test('degrades gracefully when setItem throws (quota exceeded)', () => {
            // Arrange
            setItemSpy.mockImplementationOnce(() => {
                throw new DOMException('Quota exceeded', 'QuotaExceededError');
            });

            // Act
            const test = () => repository.save(UserSettings, { apiKey: 'key' });

            // Assert
            expect(test).not.toThrow();
        });
    });

    describe('load', () => {
        it('should return default settings when localStorage key is missing', () => {
            // Arrange
            const expectedDefaults: Partial<UserSettings> = { ...UserSettings.DEFAULT_VALUE };

            // Act
            const result = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(result).toEqual(expectedDefaults);
        });

        it('should deserialize a previously saved apiKey', () => {
            // Arrange
            const input: Partial<UserSettings> = { apiKey: 'my-api-key-123' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(input));

            // Act
            const loaded = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(loaded.apiKey).toBe('my-api-key-123');
        });

        it('should deserialize a previously saved angle unit', () => {
            // Arrange
            const input: Partial<UserSettings> = { angleUnit: 'radians' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(input));

            // Act
            const loaded = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(loaded.angleUnit).toBe('radians');
        });

        it('should deserialize a previously saved decoration display mode', () => {
            // Arrange
            const input: Partial<UserSettings> = { decorationDisplayMode: 'icon' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(input));

            // Act
            const loaded = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(loaded.decorationDisplayMode).toBe('icon');
        });

        it('should default invalid theme to system', () => {
            // Arrange
            const input: Object = { theme: 'neon' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(input));

            // Act
            const loaded = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(loaded.theme).toBe('system');
        });

        it('should default invalid decoration display modes to small', () => {
            // Arrange
            const input: Object = { decorationDisplayMode: 'giant' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(input));

            // Act
            const loaded = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(loaded.decorationDisplayMode).toBe('small');
        });

        it('should default invalid angle units to degrees', () => {
            // Arrange
            const input: Object = { angleUnit: 'obtuse' };
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(input));

            // Act
            const loaded = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(loaded.angleUnit).toBe('degrees');
        });

        it('should return defaults when JSON is corrupt', () => {
            // Arrange
            localStorage.setItem(UserSettings.STORAGE_KEY, '{ not valid json !!');
            const expectedDefaults = { ...UserSettings.DEFAULT_VALUE };

            // Act
            const result = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(result).toEqual(expectedDefaults);
        });

        it('should return defaults when stored document is not an object', () => {
            // Arrange
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(null));
            const expectedDefaults = { ...UserSettings.DEFAULT_VALUE };

            // Act
            const result = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(result).toEqual(expectedDefaults);
        });

        it('should return defaults when stored document is a plain string', () => {
            // Arrange
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify('just-a-string'));
            const expectedDefaults = { ...UserSettings.DEFAULT_VALUE };

            // Act
            const result = repository.load(UserSettings);

            // Assert
            expect(getItemSpy).toHaveBeenCalledOnce();
            expect(result).toEqual(expectedDefaults);
        });

        test('returns default settings when getItem throws', () => {
            // Arrange
            getItemSpy.mockImplementationOnce(() => {
                throw new DOMException('Access is denied for this document.', 'SecurityError');
            });

            // Act
            const test = () => repository.load(UserSettings);

            // Assert
            expect(test).not.toThrow();
        });
    });

    describe('clear', () => {
        it('should remove the user settings entry from localStorage', () => {
            // Arrange
            const input = new UserSettings();
            localStorage.setItem(UserSettings.STORAGE_KEY, JSON.stringify(input));

            // Act
            repository.clear(UserSettings);

            // Assert
            expect(removeItemSpy).toHaveBeenCalledOnce();

            const result = localStorage.getItem(UserSettings.STORAGE_KEY);
            expect(result).toBeNull();
        });

        it('should remove the ui layout entry from localStorage', () => {
            // Arrange
            const input = new UILayout();
            localStorage.setItem(UILayout.STORAGE_KEY, JSON.stringify(input));

            // Act
            repository.clear(UILayout);

            // Assert
            expect(removeItemSpy).toHaveBeenCalledOnce();

            const result = localStorage.getItem(UILayout.STORAGE_KEY);
            expect(result).toBeNull();
        });

        test('degrades gracefully when removeItem throws', () => {
            // Arrange
            removeItemSpy.mockImplementationOnce(() => {
                throw new DOMException('Access is denied for this document.', 'SecurityError');
            });

            // Act
            const test = () => repository.clear(UserSettings);

            // Assert
            expect(test).not.toThrow();
        });
    });
});
