import { create } from 'zustand'

// Demo credentials are available only in the Vite development server.
const DEMO_USERS = {
  'shopkeeper:1234': { id: '1', name: 'Shopkeeper', username: 'shopkeeper', role: 'shopkeeper' },
  'admin:9999': { id: '2', name: 'Admin', username: 'admin', role: 'admin' },
}

export const useAuthStore = create((set) => ({
  user: null,

  login: async (username, pin, role) => {
    if (window.api) {
      // Electron mode: use real IPC
      const res = await window.api.auth.login({ username, pin, role })
      if (!res.ok) {
        set({ user: null })
        throw new Error(res.error)
      }
      set({ user: res.data })
      return res.data
    } else if (import.meta.env.DEV) {
      const key = `${username}:${pin}`
      const user = DEMO_USERS[key]
      if (!user || user.role !== role) {
        throw new Error('Invalid credentials. Use shopkeeper/1234 or admin/9999')
      }
      set({ user })
      return user
    } else {
      throw new Error('Secure authentication is unavailable. Restart the application and try again.')
    }
  },

  bootstrap: async (details) => {
    if (!window.api?.auth?.bootstrap) {
      throw new Error('Administrator setup is only available in the installed application')
    }
    const res = await window.api.auth.bootstrap(details)
    if (!res.ok) throw new Error(res.error)
    set({ user: res.data.user })
    return res.data
  },

  recoverAdmin: async (details) => {
    if (!window.api?.auth?.recoverAdmin) {
      throw new Error('Administrator recovery is only available in the installed application')
    }
    const res = await window.api.auth.recoverAdmin(details)
    if (!res.ok) throw new Error(res.error)
    set({ user: res.data.user })
    return res.data
  },

  logout: async () => {
    if (window.api?.auth?.logout) {
      const res = await window.api.auth.logout()
      if (!res.ok) throw new Error(res.error || 'Could not end the secure session')
    }
    set({ user: null })
  },
}))
