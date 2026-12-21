export type HostEnv = Record<string, string | undefined>;

export function getHostEnv(): HostEnv {
  const runtime = (globalThis as { process?: { env?: HostEnv } }).process;
  return runtime?.env ? { ...runtime.env } : {};
}
