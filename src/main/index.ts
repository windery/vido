import { app, BrowserWindow, shell, ipcMain, Menu, clipboard } from 'electron';
// import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { initializeFileOperations, readThemePref } from './file-operations';
import { isAppUrl, isTrustedSender } from './ipc-guard';
import { logger, writeLogToFile, getLogFilePath, sanitizeLogEntry, LogEntry } from './logger';
import { isDev, getVidoRootDir } from './paths';

// const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The built directory structure
//
// ├─┬ dist-electron
// │ ├─┬ main
// │ │ └── index.js    > Electron-Main
// │ └─┬ preload
// │   └── index.mjs   > Preload-Scripts
// ├─┬ dist
// │ └── index.html    > Electron-Renderer
//
process.env.APP_ROOT = path.join(__dirname, '../..');

export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron');
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist');
export const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;

// 后台测试模式：窗口保持隐藏、不抢焦点，仅通过日志观察运行状态。
// 用法：VIDO_BACKGROUND=1 pnpm dev
export const BACKGROUND = process.env.VIDO_BACKGROUND === '1';

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
  ? path.join(process.env.APP_ROOT, 'public')
  : RENDERER_DIST;

// --------- 启动耗时追踪（诊断用，默认关闭） ---------
// VIDO_STARTUP_TRACE=1 时输出各阶段相对耗时与主进程 RSS，用于定位启动瓶颈。
// 默认关闭：不改变正常运行的日志与性能特征。
const STARTUP_TRACE = process.env.VIDO_STARTUP_TRACE === '1';
const traceMarks: Array<{ mark: string; t: number }> = [];

function trace(mark: string): void {
  if (!STARTUP_TRACE) return;
  traceMarks.push({ mark, t: process.uptime() * 1000 });
}

function flushTrace(): void {
  if (!STARTUP_TRACE || traceMarks.length === 0) return;
  const stages = traceMarks
    .map((m, i) =>
      i === 0
        ? `${m.mark}=0`
        : `${m.mark}=+${(m.t - traceMarks[i - 1].t).toFixed(0)}ms`
    )
    .join(' ');
  logger.info('StartupTrace', 'startup stages', {
    total: `${(process.uptime() * 1000).toFixed(0)}ms`,
    stages,
    rssMain: `${(process.memoryUsage().rss / 1048576).toFixed(1)}MB`,
  });
}

trace('main:module-eval');

// Disable GPU Acceleration for Windows 7
if (process.platform === 'win32') {
  import('node:os').then((os) => {
    if (os.release().startsWith('6.1')) app.disableHardwareAcceleration();
  });
}

// Set application name for Windows 10+ notifications
if (process.platform === 'win32') app.setAppUserModelId(app.getName());

// 单实例锁：**后台测试实例不持有锁**——若测试实例持锁，用户正常启动的
// Vido（VS Code F5 / pnpm dev）会因抢锁失败而直接退出，表现为"无法启动"。
// 正常（非后台）实例保持单实例互斥语义。
if (!BACKGROUND && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// 应用菜单：全平台移除。vido 是全 vim 按键操作，菜单栏完全没有必要；
// 同时移除菜单加速键，避免 Ctrl+R/Cmd+R 等系统快捷键劫持 vim 操作
// （reload/DevTools 等调试入口仍可通过 VIDO_DEVTOOLS / 命令行获得）。
function setupAppMenu(): void {
  Menu.setApplicationMenu(null);
}

let win: BrowserWindow | null = null;
const preload = path.join(__dirname, '../preload/index.mjs');
const indexHtml = path.join(RENDERER_DIST, 'index.html');
const appOrigin = { devServerUrl: VITE_DEV_SERVER_URL, indexHtmlPath: indexHtml };

/** 特权 IPC 只接受主窗口顶层帧上的应用页面（远端页面、子帧、其他窗口一律拒绝） */
function isTrustedFrame(frame: Electron.WebFrameMain | null | undefined): boolean {
  return isTrustedSender(frame, win?.webContents.mainFrame, appOrigin);
}

// 聚焦主窗口的 web 内容。**绝不调用 win.focus() / app.focus({ steal: true }) 抢 OS 焦点**：
// dev 下代码修改会触发 vite HMR 全量重载（did-finish-load）或主进程重启（ready-to-show），
// 抢焦点会打断用户当前正在使用的其他应用——热更新可以，抢焦点不行。
// 后台测试模式下直接跳过。
function focusMainWindow(): void {
  if (BACKGROUND) return;
  if (!win) return;
  win.webContents.focus();
}

async function createWindow() {
  // macOS Dock 图标：**仅开发环境需要**。F5 / pnpm dev 跑的是 node_modules 里的
  // Electron 二进制，Dock 显示的是 Electron 默认图标，需运行时替换；而打包后的
  // .app 自带 CFBundleIconFile=icon.icns，Dock 图标本就正确，**不需要**这行。
  //
  // 且该调用是同步的：把 1024×1024 的 PNG 解码为 NSImage 实测约 79ms，原先位于
  // 建窗之前的关键路径上（占总启动 26%）。故改为「仅非打包环境」+「推迟到窗口显示后」。
  // 注意 setIcon 需要 PNG/ICNS，favicon.ico 是 ICO 格式不适用。
  const applyDevDockIcon = (): void => {
    if (process.platform !== 'darwin' || app.isPackaged) return;
    trace('win:dockicon-start');
    app.dock.setIcon(path.join(process.env.VITE_PUBLIC, 'icon.png'));
    trace('win:dockicon-end');
  };

  trace('win:browserwindow-start');
  const theme = readThemePref();
  win = new BrowserWindow({
    title: 'Vido',
    icon: path.join(process.env.VITE_PUBLIC, 'favicon.ico'),
    width: 1000,
    height: 700,
    show: false, // 等渲染完成再显示，避免白屏并确保显示时立即获得焦点
    backgroundColor: theme === 'light' ? '#f6f6f8' : '#121212', // 与主题底色一致，首帧前不闪白/闪黑
    webPreferences: {
      preload,
      // preload 读取：主题（首帧前套用）；测试 API 只在后台测试实例挂载
      additionalArguments: [`--vido-theme=${theme}`, ...(BACKGROUND ? ['--vido-test-api'] : [])],
      // Warning: Enable nodeIntegration and disable contextIsolation is not secure in production
      // nodeIntegration: true,

      // Consider using contextBridge.exposeInMainWorld
      // Read more on https://www.electronjs.org/docs/latest/tutorial/context-isolation
      contextIsolation: true,
    },
  });

  trace('window:created');

  // 全平台移除菜单栏后，文本框的 Cmd/Ctrl+C/V/X/A 编辑快捷键会失效（原本由菜单
  // 加速键提供），手动补回：macOS 用 Cmd（meta），Windows/Linux 用 Ctrl（control）
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    if (!mod) return;
    const k = input.key.toLowerCase();
    if (k === 'c') win?.webContents.copy();
    else if (k === 'v') win?.webContents.paste();
    else if (k === 'x') win?.webContents.cut();
    else if (k === 'a') win?.webContents.selectAll();
    else return;
    event.preventDefault();
  });

  // 渲染进程里程碑：拆开「创建窗口 → 首帧」这 80ms 桶
  // （did-start-loading = 渲染进程起来；dom-ready = HTML+CSS 就绪；did-finish-load = JS 执行完/Vue 挂载）
  win.webContents.on('did-start-loading', () => trace('renderer:did-start-loading'));
  win.webContents.on('dom-ready', () => trace('renderer:dom-ready'));

  // 渲染完成（首次绘制）后显示窗口并强制获取焦点；后台模式保持隐藏
  win.once('ready-to-show', () => {
    trace('window:ready-to-show');
    flushTrace();
    if (!BACKGROUND) {
      win?.show();
      focusMainWindow();
    }
    // 开发环境的 Dock 图标替换：放在显示之后，绝不阻塞首帧
    applyDevDockIcon();
  });

  if (VITE_DEV_SERVER_URL) {
    // #298
    win.loadURL(VITE_DEV_SERVER_URL);
    // 默认关闭 DevTools（TDD 工作流下用日志排查，不需要抢焦点的调试窗口）。
    // 显式设置 VIDO_DEVTOOLS=1 时再打开。
    if (process.env.VIDO_DEVTOOLS === '1') {
      win.webContents.openDevTools({ mode: 'detach' });
      // detached DevTools 是独立窗口，打开时会抢走焦点，重新聚焦回主窗口
      win.webContents.once('devtools-opened', () => {
        focusMainWindow();
      });
    }
  } else {
    win.loadFile(indexHtml);
  }

  // Test actively push message to the Electron-Renderer
  win.webContents.on('did-finish-load', () => {
    trace('renderer:did-finish-load');
    flushTrace();
    win?.webContents.send('main-process-message', new Date().toLocaleString());
    // 确保焦点在主窗口而不是开发者工具（与 ready-to-show 互为兜底）；后台模式跳过
    if (!BACKGROUND) focusMainWindow();
  });

  // 新窗口一律不开；https 链接交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) shell.openExternal(url);
    return { action: 'deny' };
  });
  // 主窗口只能停留在应用页面：任何导航（链接、脚本、重定向）离开应用都拦下，
  // 否则远端页面会继承带 preload 的主窗口
  const blockForeignNavigation = (event: Electron.Event, url: string) => {
    if (isAppUrl(url, appOrigin)) return;
    event.preventDefault();
    // 只记协议：完整 URL 可能带访问凭证/签名，不能写进日志
    let protocol = 'invalid';
    try {
      protocol = new URL(url).protocol;
    } catch {
      /* 非法地址 */
    }
    logger.warn('MainProcess', 'Blocked navigation away from app', { protocol });
  };
  win.webContents.on('will-navigate', blockForeignNavigation);
  win.webContents.on('will-redirect', blockForeignNavigation);
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());

  // 启动测试服务器：仅后台测试模式启用（测试专用端口 3002，
  // 不得占用正常 dev/F5 实例的端口，也不得在其上暴露测试接口）。
  // **必须是动态 import**：静态导入会被提升到模块顶部，模块图不受 BACKGROUND 门控约束，
  // 生产启动会白白付出 express/cors 的加载成本。
  // 实测（生产路径 A/B，同机 macOS arm64）：启动 −51ms；主进程常驻 −6MB（稳态；
  // 在 ready-to-show 时刻测得 −12MB，差异来自采样点不同）。express 模块解析本身约 44ms。
  if (BACKGROUND) {
    void import('./test-server').then(({ startTestServer }) =>
      startTestServer(win)
    );
  }
}

app
  .whenReady()
  .then(() => {
    trace('app:ready');
    // 初始化文件操作 IPC 处理器
    initializeFileOperations(isTrustedFrame);
    trace('main:file-ops');
    // 替换默认菜单，避免 Ctrl+R 被当作重载劫持
    setupAppMenu();
    trace('main:menu');
    // 创建窗口
    createWindow();
    trace('main:createWindow-returned');
    // 启动提示：运行环境 + 数据根目录（dev 用 ~/.vido-dev，与真实数据隔离）
    logger.info('MainProcess', 'Environment', { dev: isDev(), root: getVidoRootDir() });
    // 日志文件位置，便于 agent 定位排查
    logger.info('MainProcess', 'Log file', { path: getLogFilePath() });
  })
  .catch((err) =>
    logger.error('MainProcess', 'App initialization failed', err)
  );

app.on('window-all-closed', () => {
  win = null;
  if (process.platform !== 'darwin') app.quit();
});

app.on('second-instance', () => {
  if (win) {
    // Focus on the main window if the user tried to open another
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('activate', () => {
  const allWindows = BrowserWindow.getAllWindows();
  if (allWindows.length) {
    allWindows[0].focus();
  } else {
    createWindow();
  }
});

// 处理退出应用请求
ipcMain.on('quit-app', (event) => {
  if (!isTrustedFrame(event.senderFrame)) return;
  logger.info('MainProcess', '收到退出应用请求');
  app.quit();
});

// --------- Vido Logger IPC Handler ---------
ipcMain.handle('write-log', async (event, logEntry: LogEntry) => {
  try {
    if (!isTrustedFrame(event.senderFrame)) return { success: false, error: 'Untrusted IPC sender' };
    writeLogToFile(sanitizeLogEntry(logEntry));
    return { success: true };
  } catch (error) {
    logger.error('MainProcess', 'Failed to write log via IPC', error);
    return { success: false, error: (error as Error).message };
  }
});

// --------- System Clipboard Bridge ---------
// 渲染进程 p/P 粘贴外部复制内容：主进程 clipboard API 无权限/焦点限制，
// 比 navigator.clipboard.readText()（Chromium 权限模型）可靠得多。
ipcMain.handle('clipboard-read-text', (event) => {
  if (!isTrustedFrame(event.senderFrame)) return '';
  try {
    return clipboard.readText();
  } catch (error) {
    logger.error('MainProcess', 'Failed to read clipboard', error);
    return '';
  }
});
ipcMain.handle('clipboard-write-text', (event, text: string) => {
  if (!isTrustedFrame(event.senderFrame)) return false;
  try {
    clipboard.writeText(String(text ?? ''));
    return true;
  } catch (error) {
    logger.error('MainProcess', 'Failed to write clipboard', error);
    return false;
  }
});

app.on('will-quit', () => {
  logger.info('MainProcess', 'App will quit');
});
