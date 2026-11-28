// 首帧前套用已保存的主题，避免浅色偏好出现深色闪屏。
// 主题由主进程读 prefs.json → 启动参数 → preload 暴露为 window.vidoBoot。
// 独立文件而非内联脚本：CSP 只允许 'self' 脚本（不开 'unsafe-inline'）。
(function () {
  var root = document.documentElement;
  var theme = window.vidoBoot && window.vidoBoot.theme === 'light' ? 'light' : 'dark';
  root.setAttribute('data-theme', theme);
  if (theme === 'dark') root.classList.add('dark');
})();
