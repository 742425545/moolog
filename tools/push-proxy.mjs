/**
 * 极简 HTTP CONNECT 代理（仅用于本地 git 推送 workaround）。
 * 背景：本机环境中 git/libcurl 的 getaddrinfo 线程启动失败，而 Node 网络完全正常；
 * 让 git 走本代理（http.proxy=127.0.0.1:18734），由 Node 完成 DNS 与 TCP 转发，
 * TLS 仍由 git 端到端处理，凭证不经此脚本。
 * 用法：node tools/push-proxy.mjs   （Ctrl+C 退出）
 */
import net from 'node:net'

const PORT = 18734

const server = net.createServer((socket) => {
  socket.once('data', (buf) => {
    const head = buf.toString('latin1')
    if (!head.startsWith('CONNECT ')) return socket.destroy()
    const lineEnd = head.indexOf('\r\n')
    const target = head.slice(8, lineEnd).split(' ')[0] // host:port
    const [host, portStr] = target.split(':')
    const rest = buf.slice(head.indexOf('\r\n\r\n') + 4) // CONNECT 头之后可能紧跟的数据

    const upstream = net.connect(Number(portStr) || 443, host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (rest.length) upstream.write(rest)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
  })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[push-proxy] listening on http://127.0.0.1:${PORT}`)
})
