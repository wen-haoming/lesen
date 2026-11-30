/** 平台登录痕迹检测（不记录、不展示 cookie 值） */

export type PlatformLoginStatus = 'checking' | 'logged-in' | 'logged-out' | 'unknown' | 'error'

export type PlatformSessions = {
  xueqiu: PlatformLoginStatus
  x: PlatformLoginStatus
  weibo: PlatformLoginStatus
}

const X_SESSION_COOKIE_NAMES = ['auth_token', 'ct0', 'twid'] as const
const XUEQIU_SESSION_COOKIE_NAMES = ['u', 'xq_is_login', 'xq_a_token', 'xq_r_token', 'xqat'] as const
/** 微博游客也会下发 SUB/SUBP/XSRF-TOKEN；只有同时具备登录态标记 cookie 才视为已登录 */
const WEIBO_AUTH_COOKIE_NAMES = ['SSOLoginState', 'ALF', 'SCF'] as const
const WEIBO_SESSION_COOKIE_NAMES = [
  'SUB',
  'SSOLoginState',
  'ALF',
  'SCF',
  'XSRF-TOKEN',
  'SUBP',
  'WBPSESS',
] as const

export function classifyXueqiuSession(input: {
  readable: boolean
  uid?: string
  hasLoginFlag?: boolean
  hasToken?: boolean
  explicitLoggedOut?: boolean
}): PlatformLoginStatus {
  if (!input.readable) return 'unknown'
  if (input.explicitLoggedOut) return 'logged-out'
  if (input.uid || input.hasLoginFlag) return 'logged-in'
  if (input.hasToken) return 'unknown'
  return 'logged-out'
}

/** 仅根据 cookie 名是否存在判定，不接收/不返回 cookie 值；游客也会有 ct0，必须有 auth_token */
export function classifyXSessionFromNames(names: string[], readable: boolean): PlatformLoginStatus {
  if (!readable) return 'unknown'
  const set = new Set(names.map((n) => String(n || '')))
  return set.has('auth_token') ? 'logged-in' : 'logged-out'
}

/** 微博游客同样会下发 SUB；必须同时存在 SUB 与登录态标记（SSOLoginState / ALF / SCF）才判已登录 */
export function classifyWeiboSessionFromNames(
  names: string[],
  readable: boolean,
): PlatformLoginStatus {
  if (!readable) return 'unknown'
  const set = new Set(names.map((n) => String(n || '')))
  if (set.has('SUB') && WEIBO_AUTH_COOKIE_NAMES.some((n) => set.has(n))) return 'logged-in'
  return 'logged-out'
}

export function shouldShowLoginCta(status: PlatformLoginStatus): boolean {
  return status === 'logged-out'
}

export {
  X_SESSION_COOKIE_NAMES,
  XUEQIU_SESSION_COOKIE_NAMES,
  WEIBO_AUTH_COOKIE_NAMES,
  WEIBO_SESSION_COOKIE_NAMES,
}
