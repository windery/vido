// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { isAppUrl, isTrustedSender } from '../ipc-guard';

const prod = { indexHtmlPath: '/Applications/Vido.app/Contents/Resources/app.asar/dist/index.html' };
const dev = { devServerUrl: 'http://localhost:5173/', indexHtmlPath: '/x/dist/index.html' };

describe('isAppUrl', () => {
  it('打包：只认 index.html 本身（忽略 hash/query）', () => {
    expect(isAppUrl('file:///Applications/Vido.app/Contents/Resources/app.asar/dist/index.html#/x', prod)).toBe(true);
    expect(isAppUrl('file:///etc/passwd', prod)).toBe(false);
    expect(isAppUrl('https://evil.example/', prod)).toBe(false);
    expect(isAppUrl('javascript:alert(1)', prod)).toBe(false);
    expect(isAppUrl('not a url', prod)).toBe(false);
  });

  it('dev：只认 dev 服务器同源', () => {
    expect(isAppUrl('http://localhost:5173/?a=1', dev)).toBe(true);
    expect(isAppUrl('http://localhost:5174/', dev)).toBe(false);
    expect(isAppUrl('https://localhost:5173/', dev)).toBe(false);
  });
});

describe('isTrustedSender', () => {
  const main = { url: 'http://localhost:5173/', parent: null };

  it('主窗口顶层帧 + 应用地址：放行', () => {
    expect(isTrustedSender(main, main, dev)).toBe(true);
  });

  it('子帧、别的窗口、主窗口被导航到外部地址：拒绝', () => {
    expect(isTrustedSender({ url: 'http://localhost:5173/', parent: main }, main, dev)).toBe(false);
    expect(isTrustedSender({ url: 'http://localhost:5173/', parent: null }, main, dev)).toBe(false);
    const hijacked = { url: 'https://evil.example/', parent: null };
    expect(isTrustedSender(hijacked, hijacked, dev)).toBe(false);
    expect(isTrustedSender(null, main, dev)).toBe(false);
  });
});
