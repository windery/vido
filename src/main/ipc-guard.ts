/**
 * 主进程特权能力的守门（纯函数，便于测试）：
 * - 只有应用自己的页面（dev 服务器同源 / 打包后的 index.html）算可信来源；
 * - 特权 IPC 只接受主窗口顶层帧且地址是应用页面的调用（远端页面、子帧一律拒绝）；
 * - 主窗口不允许导航到应用之外的地址。
 */
import { pathToFileURL } from 'node:url';

export interface AppOrigin {
  /** dev：VITE_DEV_SERVER_URL；打包：undefined */
  devServerUrl?: string;
  /** 打包后的 index.html 绝对路径 */
  indexHtmlPath: string;
}

/** url 是否为应用自身页面（忽略 hash/query） */
export function isAppUrl(url: string, origin: AppOrigin): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (origin.devServerUrl) {
    return u.origin === new URL(origin.devServerUrl).origin;
  }
  const index = pathToFileURL(origin.indexHtmlPath);
  return u.protocol === 'file:' && u.pathname === index.pathname;
}

/** 最小化的帧形状（Electron WebFrameMain 的子集），便于测试 */
export interface FrameLike {
  url: string;
  parent: unknown;
}

/** 特权 IPC 的发送者校验：必须是主窗口的顶层帧，且当前地址是应用页面 */
export function isTrustedSender(frame: FrameLike | null | undefined, mainFrame: FrameLike | null | undefined, origin: AppOrigin): boolean {
  if (!frame || !mainFrame) return false;
  if (frame !== mainFrame || frame.parent) return false;
  return isAppUrl(frame.url, origin);
}
