import { ipcRenderer, contextBridge } from 'electron';

// --------- Expose some API to the Renderer process ---------
// 只放行应用实际用到的通道：渲染进程若被注入脚本（如粘贴进内容的恶意 HTML），也碰不到其他主进程能力
const INVOKE_CHANNELS = new Set(['save-json-file', 'load-json-file', 'json-file-exists', 'delete-json-file', 'list-json-files']);
const SEND_CHANNELS = new Set(['quit-app']);
const ON_CHANNELS = new Set(['main-process-message']);

function assertChannel(allowed: Set<string>, channel: string): void {
  if (!allowed.has(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
}

contextBridge.exposeInMainWorld('ipcRenderer', {
  on(...args: Parameters<typeof ipcRenderer.on>) {
    const [channel, listener] = args;
    assertChannel(ON_CHANNELS, channel);
    return ipcRenderer.on(channel, (event, ...args) =>
      listener(event, ...args)
    );
  },
  off(...args: Parameters<typeof ipcRenderer.off>) {
    const [channel, ...omit] = args;
    assertChannel(ON_CHANNELS, channel);
    return ipcRenderer.off(channel, ...omit);
  },
  send(...args: Parameters<typeof ipcRenderer.send>) {
    const [channel, ...omit] = args;
    assertChannel(SEND_CHANNELS, channel);
    return ipcRenderer.send(channel, ...omit);
  },
  invoke(...args: Parameters<typeof ipcRenderer.invoke>) {
    const [channel, ...omit] = args;
    assertChannel(INVOKE_CHANNELS, channel);
    return ipcRenderer.invoke(channel, ...omit);
  },
});

// 启动主题：主进程在建窗前读 prefs.json 经启动参数传入，index.html 内联脚本在首帧前套用（不再读旧版 localStorage）
const bootTheme = process.argv.find((a) => a.startsWith('--vido-theme='))?.split('=')[1] === 'light' ? 'light' : 'dark';
contextBridge.exposeInMainWorld('vidoBoot', { theme: bootTheme });

// --------- Vido Logger API ---------
contextBridge.exposeInMainWorld('vidoLogger', {
  writeLog: (logEntry: { level: string; module: string; message: string; data?: any }) => {
    return ipcRenderer.invoke('write-log', logEntry);
  },
});

// --------- System Clipboard API ---------
// p/P 粘贴系统剪贴板（外部复制内容）：走主进程 clipboard，规避渲染进程权限限制。
contextBridge.exposeInMainWorld('vidoClipboard', {
  readText: (): Promise<string> => ipcRenderer.invoke('clipboard-read-text'),
  writeText: (text: string): Promise<boolean> => ipcRenderer.invoke('clipboard-write-text', text),
});

// --------- Test API for keyboard simulation ---------
contextBridge.exposeInMainWorld('testAPI', {
  onKeyboardEvent: (callback: (data: { key: string }) => void) => {
    ipcRenderer.on('test-keyboard-event', (event, data) => callback(data));
  },
  onKeyboardSequence: (callback: (data: { keys: string[] }) => void) => {
    ipcRenderer.on('test-keyboard-sequence', (event, data) => callback(data));
  },
  simulateKey: (key: string) => {
    // 直接在渲染进程中分发键盘事件
    const event = new KeyboardEvent('keydown', {
      key: key,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(event);
  },
  simulateSequence: (keys: string[]) => {
    // 依次模拟按键序列
    keys.forEach((key, index) => {
      setTimeout(() => {
        const event = new KeyboardEvent('keydown', {
          key: key,
          bubbles: true,
          cancelable: true,
        });
        document.dispatchEvent(event);
      }, index * 50); // 每个按键间隔50ms
    });
  },
  isEnabled: () => {
    // 在开发环境下启用测试API
    return process.env.NODE_ENV === 'development';
  },
});
