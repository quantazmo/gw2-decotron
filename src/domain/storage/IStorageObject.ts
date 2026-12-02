export interface IStorageObject {
    readonly DEFAULT_VALUE: Readonly<Partial<IStorageObject>>;
    readonly STORAGE_KEY: string;
}

export type Constructor<T> = new (...args: any[]) => T;