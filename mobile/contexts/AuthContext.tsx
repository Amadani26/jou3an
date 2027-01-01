import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { AppState } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import {
  authLogin,
  authLogout,
  authMe,
  authSignup,
  clearSession,
  deleteMyAccount,
  getCachedUser,
  getToken,
  saveCachedUser,
  saveToken,
  setSessionExpiredHandler,
  type AuthResponse,
  type User,
} from '../lib/api'
import { HISTORY_KEY, checkSession } from '../lib/session'
import { resetSwipeSession } from '../lib/swipeSession'

interface AuthContextValue {
  user: User | null
  isLoading: boolean
  isAuthenticated: boolean
  login: (email: string, password: string) => Promise<User>
  signup: (name: string, email: string, password: string) => Promise<User>
  logout: () => Promise<void>
  /**
   * Delete the account for good, then clear this phone. Throws, leaving the user
   * signed in, unless the server confirmed it.
   */
  deleteAccount: () => Promise<void>
  /**
   * Replace the cached user after a server write (the taste quiz, a preference
   * edit). Without it the quiz saves successfully and then prefills from stale
   * answers the next time it is opened from Profile.
   */
  applyUser: (user: User) => void
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

/** How often to re-check a login we couldn't confirm at launch. */
const RECHECK_MS = 20_000

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  /** We hold a token the server hasn't been able to confirm yet. */
  const [unconfirmed, setUnconfirmed] = useState(false)

  /** Everything on this device that belongs to the signed-in user. */
  const forgetUser = useCallback(() => {
    setUser(null)
    setUnconfirmed(false)
    queryClient.removeQueries({ queryKey: [HISTORY_KEY] })
  }, [queryClient])

  const remember = useCallback((next: User) => {
    setUser(next)
    // Only ever a convenience for the next offline launch — never worth failing over.
    saveCachedUser(next).catch(() => {})
  }, [])

  /** Ask the server about the stored token. Only a real 401 signs anyone out. */
  const confirmSession = useCallback(async () => {
    const token = await getToken()
    if (!token) return
    const check = await checkSession(authMe)
    // Signed out, or in as someone else, while we waited.
    if ((await getToken()) !== token) return
    if (check.kind === 'valid') remember(check.user)
    if (check.kind === 'expired') {
      await clearSession()
      forgetUser()
    }
    setUnconfirmed(check.kind === 'unknown')
  }, [remember, forgetUser])

  // Launch: trust what is on the device straight away, then confirm it. The
  // splash only waits for the network when there is a token but no saved user.
  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const cached = (await getToken()) ? await getCachedUser() : null
        if (cached && active) {
          setUser(cached)
          setIsLoading(false)
        }
        await confirmSession()
      } catch {
        /* unreadable storage — carry on as a guest rather than hang the splash */
      } finally {
        if (active) setIsLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [confirmSession])

  // Back online? Try again on a timer and whenever the app is reopened.
  useEffect(() => {
    if (!unconfirmed) return
    const recheck = () => void confirmSession().catch(() => {})
    const timer = setInterval(recheck, RECHECK_MS)
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') recheck()
    })
    return () => {
      clearInterval(timer)
      sub.remove()
    }
  }, [unconfirmed, confirmSession])

  // A 401 on any other request: lib/api has already dropped the token.
  useEffect(() => {
    setSessionExpiredHandler(forgetUser)
    return () => setSessionExpiredHandler(null)
  }, [forgetUser])

  const start = useCallback(
    async ({ token, user: next }: AuthResponse) => {
      await saveToken(token)
      setUnconfirmed(false)
      remember(next)
      return next
    },
    [remember],
  )

  const login = useCallback(
    async (email: string, password: string) => start(await authLogin({ email, password })),
    [start],
  )

  const signup = useCallback(
    async (name: string, email: string, password: string) =>
      start(await authSignup({ name, email, password })),
    [start],
  )

  const applyUser = remember

  // The device first, the server after: logging out must work offline, and the
  // server holds nothing for a stateless token anyway.
  const logout = useCallback(async () => {
    await clearSession()
    forgetUser()
    authLogout().catch(() => {})
  }, [forgetUser])

  // The server first this time: nothing on the phone goes until it says yes.
  const deleteAccount = useCallback(async () => {
    await deleteMyAccount()
    // The login is already dead, so a storage hiccup must not look like a failure.
    await clearSession().catch(() => {})
    resetSwipeSession()
    forgetUser()
  }, [forgetUser])

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: Boolean(user),
        login,
        signup,
        logout,
        deleteAccount,
        applyUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
