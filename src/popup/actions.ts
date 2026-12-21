import { webext, xOrigin } from '../webext'

export async function setXAccess(enabled: boolean): Promise<boolean> {
  const permission = { origins: [xOrigin] }
  if (enabled) return webext.permissions.request(permission)
  await webext.permissions.remove(permission)
  return !(await webext.permissions.contains(permission))
}

export async function clearCache(): Promise<void> {
  const ok = await webext.runtime.sendMessage({ type: 'clear' })
  if (!ok) throw new Error('Could not clear cache')
}
