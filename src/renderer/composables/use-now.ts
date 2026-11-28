import { ref, onMounted, onUnmounted, type Ref } from 'vue';

/**
 * 全局分钟时钟：所有依赖「现在」的显示（头部时钟、Today/过期标记、日历今天）共用一个对齐整分的计时器。
 * 桌面应用常驻多日，若各处在渲染时各自 new Date()，跨午夜后「今天」不会刷新；
 * 头部时钟若按启动时刻每 60s 刷新，最多慢 59 秒。
 */
const now = ref(new Date());
let timer: ReturnType<typeof setTimeout> | null = null;
let users = 0;

function tick(): void {
  now.value = new Date();
  timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 20);
}

export function useNow(): Readonly<Ref<Date>> {
  onMounted(() => {
    if (users++ === 0) tick();
  });
  onUnmounted(() => {
    if (--users === 0 && timer) {
      clearTimeout(timer);
      timer = null;
    }
  });
  return now;
}
