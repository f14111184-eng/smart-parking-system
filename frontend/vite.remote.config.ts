import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config'

const localUpstream = process.env.PARKING_LOCAL_UPSTREAM
const remoteUpstream = process.env.PARKING_REMOTE_UPSTREAM
if (localUpstream && remoteUpstream) throw new Error('Set only one parking upstream')
if (localUpstream && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(localUpstream)) {
  throw new Error('PARKING_LOCAL_UPSTREAM must be an explicit HTTP loopback origin')
}
const target = new URL(localUpstream || remoteUpstream || '')
if (target.protocol !== (localUpstream ? 'http:' : 'https:') || target.username || target.password ||
    target.pathname !== '/' || target.search || target.hash) {
  throw new Error('PARKING_REMOTE_UPSTREAM 必須為 HTTPS origin')
}
const allowRefresh = !localUpstream && process.env.PARKING_ENABLE_REMOTE_REFRESH === '1'
const prefix = '/backend'
const allowedGet = new Set(['/api/parking', '/api/fees', '/api/parking/events'])
const refresh = '/api/parking/refresh'
const reply = (error: string) => JSON.stringify({ error })

export default defineConfig(mergeConfig(base, {
  cacheDir: "node_modules/.vite-parking-remote",
  define: {
    'import.meta.env.VITE_REMOTE_PROXY_READY': JSON.stringify('true'),
    'import.meta.env.VITE_REMOTE_REFRESH_READY': JSON.stringify(String(allowRefresh)),
  },
  plugins: [{
    name: 'parking-remote-proxy-allowlist',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith(prefix+'/')) return next()
        const path = req.url.slice(prefix.length)
        if (allowedGet.has(path) && req.method === 'GET') return next()
        if (path === refresh && req.method === 'POST' && allowRefresh &&
            req.headers['x-parking-remote-refresh'] === '1' &&
            req.headers.origin === 'http://'+req.headers.host) return next()
        const status = allowedGet.has(path) || path === refresh ? 405 : 404
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(reply('route_not_allowed'))
      })
    },
  }],
  server: {
    host: '127.0.0.1',
    proxy: {
      '^/backend/api/(?:parking(?:/events|/refresh)?|fees)$': {
        target: target.origin,
        changeOrigin: true,
        secure: true,
        followRedirects: false,
        ws: false,
        rewrite: (path: string) => path.slice(prefix.length),
        configure(proxy) {
          proxy.on('proxyReq', outgoing => {
            for (const name of ['cookie', 'authorization', 'proxy-authorization', 'origin', 'referer',
              'x-parking-remote-refresh', 'x-parking-mock-refresh']) outgoing.removeHeader(name)
            if (!localUpstream) outgoing.setHeader('ngrok-skip-browser-warning', 'true')
          })
          proxy.on('proxyRes', (upstream, _request, downstream) => {
            downstream.once('close', () => {
              if (!upstream.complete) upstream.destroy()
            })
          })
          proxy.on('error', (_error, _request, response) => {
            if (!('writeHead' in response)) return
            if (!response.headersSent && !response.writableEnded) {
              response.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
              response.end(reply('upstream_unavailable'))
            } else if (!response.writableEnded) response.destroy()
          })
        },
      },
    },
  },
}))
