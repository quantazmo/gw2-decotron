import { DEBUG, LogLevel } from "../config/constants";

export class Logger {
    static debug(caller: object | string, message: string, ...optionalParams: any[]): void {
        if (DEBUG.LOG_LEVEL < LogLevel.DEBUG) return;
        console.log(this.formatMessage(caller, message), ...optionalParams);
    }

    static info(caller: object | string, message: string, ...optionalParams: any[]): void {
        if (DEBUG.LOG_LEVEL < LogLevel.INFO) return;
        console.log(this.formatMessage(caller, message), ...optionalParams);
    }

    static warn(caller: object | string, message: string, ...optionalParams: any[]): void {
        if (DEBUG.LOG_LEVEL < LogLevel.WARN) return;
        console.warn(this.formatMessage(caller, message), ...optionalParams);
    }

    static error(caller: object | string, message: string, ...optionalParams: any[]): void {
        if (DEBUG.LOG_LEVEL < LogLevel.ERROR) return;
        console.error(this.formatMessage(caller, message), ...optionalParams);
    }

    private static formatMessage(caller: object | string, message: string): string {
        const callerName = typeof caller === 'string' ? caller : caller.constructor.name;
        return `[${callerName}] ${message}`;
    }
}