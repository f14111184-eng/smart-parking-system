// Test-only controls passed in-process. No HTTP route can publish test frames.
export function createMockSse({ responseMode = () => 'stream', onLifecycle = () => {} } = {}) {
  const clients = new Set()
  return {
    get active() { return clients.size },
    serve(request, response) {
      const mode = responseMode()
      const headers = { 'Cache-Control': 'no-cache, no-transform', 'X-Parking-SSE-Mock': 'fixture' }
      if (mode === 'terminal') {
        response.writeHead(204, headers)
        response.end()
        return
      }
      if (mode === 'wrong-type') {
        response.writeHead(200, { ...headers, 'Content-Type': 'application/json' })
        response.end('{}')
        return
      }
      response.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
      clients.add(response)
      response.once('close', () => {
        clients.delete(response)
        onLifecycle({ phase: 'closed', active: clients.size })
      })
      onLifecycle({ phase: 'opened', active: clients.size, origin: request.headers.origin })
      response.write(': Mock SSE ready\n\n')
    },
    write(frame) {
      for (const response of clients) {
        if (!response.writableEnded && !response.destroyed) response.write(frame)
      }
    },
    disconnect() {
      for (const response of clients) {
        if (!response.writableEnded && !response.destroyed) response.end()
      }
    },
  }
}
