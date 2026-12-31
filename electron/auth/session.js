function createSessionManager(mainWindow) {
  const sessions = new Map()
  const boundWebContents = new WeakSet()
  const getMainWindow = typeof mainWindow === 'function' ? mainWindow : () => mainWindow

  const assertTrustedSender = (event) => {
    const webContents = getMainWindow()?.webContents
    if (
      !webContents ||
      event?.sender !== webContents ||
      event?.senderFrame !== webContents.mainFrame
    ) {
      throw new Error('Untrusted IPC sender')
    }

    if (!boundWebContents.has(webContents)) {
      boundWebContents.add(webContents)
      webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) sessions.delete(webContents.id)
      })
    }
  }

  return {
    assertTrustedSender,
    establish(event, user) {
      assertTrustedSender(event)
      sessions.set(event.sender.id, {
        id: user.id,
        name: user.name,
        username: user.username,
        role: user.role,
      })
    },
    get(event, requiredRole) {
      assertTrustedSender(event)
      const user = sessions.get(event.sender.id)
      if (!user) throw new Error('Please sign in to continue')
      if (requiredRole && user.role !== requiredRole) {
        throw new Error('You are not authorized to perform this action')
      }
      return user
    },
    clear(event) {
      assertTrustedSender(event)
      return sessions.delete(event.sender.id)
    },
  }
}

module.exports = { createSessionManager }
