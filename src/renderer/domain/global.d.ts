// Global type definitions for Electron preload APIs

declare global {
  interface Window {
    ipcRenderer: {
      send: (channel: string, ...args: any[]) => void;
      invoke: (channel: string, ...args: any[]) => Promise<any>;
    };
    
    vidoLogger: {
      writeLog: (logEntry: { level: string; module: string; message: string; data?: any }) => Promise<void>;
    };
  }
}

export {};