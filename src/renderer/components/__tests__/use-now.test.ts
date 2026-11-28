import { describe, it, expect, vi, afterEach } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { useNow } from '../../composables/use-now';

const Clock = defineComponent({
  setup() {
    const now = useNow();
    return () => h('span', now.value.toISOString());
  },
});

describe('useNow 全局分钟时钟', () => {
  afterEach(() => vi.useRealTimers());

  it('对齐整分刷新（不按启动时刻 +60s），跨午夜后「今天」随之更新', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 28, 23, 59, 30));
    const w = mount(Clock);
    try {
      await nextTick();
      expect(new Date(w.text()).getMinutes()).toBe(59);

      await vi.advanceTimersByTimeAsync(31_000); // 刚过 00:00:00，而不是等到 00:00:30
      const d = new Date(w.text());
      expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([29, 0, 0]);
    } finally {
      w.unmount();
    }
  });

  it('所有组件卸载后停止计时器', () => {
    vi.useFakeTimers();
    const a = mount(Clock);
    const b = mount(Clock);
    a.unmount();
    expect(vi.getTimerCount()).toBe(1);
    b.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
