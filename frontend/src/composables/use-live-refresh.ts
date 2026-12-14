import { onMounted, onUnmounted } from "vue";
import type { ChangeEvent } from "../types";

export function useLiveRefresh(resources: string[], reload: () => void | Promise<void>): void {
  const onChange = (event: Event) => {
    const change = (event as CustomEvent<ChangeEvent>).detail;
    if (resources.includes(change.resource)) void reload();
  };
  const resync = () => void reload();
  onMounted(() => {
    window.addEventListener("app:changed", onChange);
    window.addEventListener("app:resync", resync);
  });
  onUnmounted(() => {
    window.removeEventListener("app:changed", onChange);
    window.removeEventListener("app:resync", resync);
  });
}
