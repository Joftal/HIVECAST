/** 即时落库的系统偏好键：不进入设置页脏状态，也不产生可撤销快照。 */
export const IMMEDIATE_SETTING_KEYS = new Set<string>(["closeAction", "preventSleep"]);

export function countDeferredSettingChanges(
  base: Record<string, unknown>,
  current: Record<string, unknown>,
): number {
  return Object.keys(current).filter(
    (key) =>
      !IMMEDIATE_SETTING_KEYS.has(key) &&
      JSON.stringify(current[key]) !== JSON.stringify(base[key]),
  ).length;
}
