type Subscribe = (handler: (visible: boolean) => void) => Promise<() => void>;

export function pollWhileVisible(load: () => void, interval: number, subscribe: Subscribe) {
  let visible = true;
  let closed = false;
  let timer: number | undefined;
  let unsubscribe: (() => void) | undefined;
  function update(refresh: boolean) {
    if (closed || !visible || document.hidden) {
      window.clearInterval(timer);
      timer = undefined;
    } else if (timer === undefined) {
      if (refresh) load();
      timer = window.setInterval(load, interval);
    }
  }
  const changed = () => update(true);
  document.addEventListener("visibilitychange", changed);
  void subscribe((next) => { visible = next; changed(); }).then((stop) => {
    if (closed) stop(); else unsubscribe = stop;
  }).catch(() => undefined);
  update(false);
  return () => {
    closed = true;
    update(false);
    document.removeEventListener("visibilitychange", changed);
    unsubscribe?.();
  };
}
