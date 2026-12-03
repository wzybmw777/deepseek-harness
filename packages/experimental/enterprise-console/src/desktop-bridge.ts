/**
 * Local desktop driver bridge: relays `cua-driver` calls made inside a tenant
 * container to the desktop client the team member keeps open, so the agent can
 * drive that member's own machine instead of a virtual desktop.
 * @module @deepseek-ai/dsh-enterprise-console/desktop-bridge
 */

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { EnterpriseRequestSession } from './api.ts'
import { HttpError, readBody, requestHeader, sendError, sendJson } from './http.ts'
import type { EnterpriseStore } from './store.ts'
import type { TeamRecord } from './types.ts'

/** WebSocket path a desktop client keeps open; mounted below the public prefix. */
export const DESKTOP_BRIDGE_PATH = '/enterprise/api/desktop/bridge'

/** HTTP path the tenant-side wrapper posts one driver call to. */
export const DESKTOP_EXEC_PATH = '/enterprise/api/desktop/exec'

const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_EXEC_BODY_BYTES = 256 * 1024
const MAX_ARGV_ITEMS = 8
const MAX_ARGV_BYTES = 256 * 1024
const MAX_RESULT_BYTES = 4 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 65_000
const HEARTBEAT_MS = 30_000
const STALE_MS = 90_000
const MAX_PENDING_CALLS = 32
const PROBE_MS = 1_500
const OFFLINE_MESSAGE = '本机客户端未连接，请打开织流客户端'
const SECRET_FILE = 'desktop-bridge.secret'
const AUDIT_FILE = 'desktop-bridge-audit.log'

/** One completed driver call, as the wrapper must see it. */
interface ExecResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** A driver call waiting for the desktop client's answer. */
interface PendingCall {
  readonly teamId: string
  settle(result: ExecResult): void
  fail(error: Error): void
}

/** Console settings the bridge needs. */
export interface DesktopBridgeOptions {
  /** Public mount prefix the console answers below, for example `/harness`. */
  readonly publicPathPrefix: string
  /** Private catalog directory; holds the shared secret and the audit log. */
  readonly dataDir: string
  /** Enterprise catalog, read for team membership and status. */
  readonly store: EnterpriseStore
  /** Resolves the console session cookie of a client request. */
  readonly authenticate: (request: IncomingMessage) => EnterpriseRequestSession | undefined
  /** Longest single driver call the bridge waits for. */
  readonly timeoutMs?: number
  /** Diagnostic sink for attachments and failed sockets. */
  readonly logger?: { info(message: string): void; warn(error: Error): void }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The failure a closed, replaced, or silent client must produce: the wrapper
 * contract turns it into HTTP 503 `desktop_offline`, never a generic 500.
 * @returns a fresh bridge error for the 503 response.
 */
function desktopOffline(): HttpError {
  return new HttpError(503, OFFLINE_MESSAGE, 'desktop_offline')
}

function parseExecBody(body: Buffer): readonly string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString('utf8')) as unknown
  } catch {
    throw new HttpError(400, '驱动调用请求体不是有效 JSON', 'invalid_json')
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.argv)) {
    throw new HttpError(400, '驱动调用请求体缺少 argv', 'invalid_argv')
  }
  const argv: string[] = []
  let bytes = 0
  for (const item of parsed.argv) {
    if (typeof item !== 'string') throw new HttpError(400, 'argv 只能包含字符串', 'invalid_argv')
    bytes += Buffer.byteLength(item)
    argv.push(item)
  }
  if (argv.length === 0 || argv.length > MAX_ARGV_ITEMS) throw new HttpError(400, 'argv 数量超出范围', 'invalid_argv')
  if (bytes > MAX_ARGV_BYTES) throw new HttpError(413, 'argv 过大', 'invalid_argv')
  return argv
}

function parseResult(value: unknown): ExecResult {
  if (!isRecord(value) || typeof value.code !== 'number' || !Number.isInteger(value.code)) {
    throw new Error('desktop client returned an invalid result')
  }
  const stdout = typeof value.stdout === 'string' ? value.stdout : ''
  const stderr = typeof value.stderr === 'string' ? value.stderr : ''
  return { code: value.code, stdout, stderr }
}

/** Encode one unmasked server-to-client WebSocket text frame. */
function encodeTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8')
  const length = payload.byteLength
  let header: Buffer
  if (length < 126) {
    header = Buffer.from([0x81, length])
  } else if (length < 65_536) {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x81
    header[1] = 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  return Buffer.concat([header, payload])
}

/** Encode one unmasked control frame (close, ping, or pong). */
function encodeControlFrame(opcode: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  return Buffer.concat([Buffer.from([0x80 | opcode, payload.byteLength]), payload])
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  const reason = status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Bad Request'
  const body = `${message}\n`
  socket.write(
    `HTTP/1.1 ${status} ${reason}\r\n`
    + 'connection: close\r\ncontent-type: text/plain; charset=utf-8\r\n'
    + `content-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  )
  socket.destroy()
}

/** One upgraded socket: frame parsing, text delivery, and heartbeat replies. */
class WebSocketPeer {
  private buffer: Buffer = Buffer.alloc(0)
  private fragments: Buffer[] = []
  private fragmentOpcode = 0
  private closed = false
  private lastSeen = Date.now()
  private readonly probes = new Set<(alive: boolean) => void>()

  /**
   * @param socket - upgraded duplex owned by this peer.
   * @param onText - receives every complete text message.
   * @param onClosed - runs once when the socket ends.
   */
  constructor(
    private readonly socket: Duplex,
    private readonly onText: (text: string) => void,
    private readonly onClosed: () => void,
  ) {
    socket.on('data', (chunk: Buffer) => { this.push(chunk) })
    socket.on('close', () => { this.finish() })
    socket.on('error', () => { this.finish() })
  }

  /** True when the client has been silent past the heartbeat window. */
  stale(): boolean {
    return Date.now() - this.lastSeen > STALE_MS
  }

  /** True once the socket can no longer carry frames. */
  isClosed(): boolean {
    return this.closed
  }

  /**
   * Ask the client to prove it is still reachable. A killed process keeps its
   * TCP socket in the kernel long enough that the `close` event arrives late,
   * so a call probes first instead of waiting for a timeout.
   * @param timeoutMs - how long a healthy client has to answer.
   * @returns true when the client answered before the deadline.
   */
  probe(timeoutMs: number): Promise<boolean> {
    if (this.closed) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      // eslint-disable-next-line prefer-const -- assigned after the closure that reads it
      let timer: ReturnType<typeof setTimeout>
      const done = (alive: boolean): void => {
        clearTimeout(timer)
        this.probes.delete(done)
        resolve(alive)
      }
      timer = setTimeout(() => { done(false) }, timeoutMs)
      timer.unref()
      this.probes.add(done)
      this.socket.write(encodeControlFrame(0x9))
    })
  }

  /** Append bytes and consume every complete frame they hold. */
  push(chunk: Buffer): void {
    this.lastSeen = Date.now()
    this.buffer = this.buffer.byteLength === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    while (!this.closed && this.consumeFrame()) {
      // Every iteration consumes at least one complete frame.
    }
  }

  /** Send one JSON text message. */
  send(value: unknown): void {
    if (this.closed) throw new Error('desktop bridge socket is closed')
    this.socket.write(encodeTextFrame(JSON.stringify(value)))
  }

  /** Send a protocol ping so a dead client is noticed before a call times out. */
  ping(): void {
    if (!this.closed) this.socket.write(encodeControlFrame(0x9))
  }

  /** Close the socket once, ignoring later calls. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.socket.write(encodeControlFrame(0x8))
    this.socket.destroy()
    this.answerProbes(false)
  }

  private finish(): void {
    if (this.closed) return
    this.closed = true
    this.answerProbes(false)
    this.onClosed()
  }

  private answerProbes(alive: boolean): void {
    for (const done of [...this.probes]) done(alive)
  }

  private consumeFrame(): boolean {
    const data = this.buffer
    if (data.byteLength < 2) return false
    const first = data[0] ?? 0
    const second = data[1] ?? 0
    const fin = (first & 0x80) !== 0
    const opcode = first & 0x0f
    const masked = (second & 0x80) !== 0
    let length = second & 0x7f
    let offset = 2
    if (length === 126) {
      if (data.byteLength < 4) return false
      length = data.readUInt16BE(2)
      offset = 4
    } else if (length === 127) {
      if (data.byteLength < 10) return false
      const wide = data.readBigUInt64BE(2)
      if (wide > BigInt(MAX_RESULT_BYTES)) {
        this.close()
        return false
      }
      length = Number(wide)
      offset = 10
    }
    const maskOffset = offset
    if (masked) offset += 4
    if (data.byteLength < offset + length) return false
    const payload = Buffer.from(data.subarray(offset, offset + length))
    if (masked) {
      for (let index = 0; index < payload.byteLength; index += 1) {
        payload[index] = (payload[index] ?? 0) ^ (data[maskOffset + (index % 4)] ?? 0)
      }
    }
    this.buffer = data.subarray(offset + length)
    this.handleFrame(opcode, fin, payload)
    return true
  }

  private handleFrame(opcode: number, fin: boolean, payload: Buffer): void {
    if (opcode === 0x8) {
      this.close()
      return
    }
    this.answerProbes(true)
    if (opcode === 0x9) {
      this.socket.write(encodeControlFrame(0xa, payload))
      return
    }
    if (opcode === 0xa) return
    if (opcode === 0x0) {
      if (this.fragmentOpcode === 0) return
      this.fragments.push(payload)
      if (!fin) return
      const complete = Buffer.concat(this.fragments).toString('utf8')
      this.fragments = []
      this.fragmentOpcode = 0
      this.onText(complete)
      return
    }
    if (opcode !== 0x1) return
    if (fin) {
      this.onText(payload.toString('utf8'))
      return
    }
    this.fragmentOpcode = opcode
    this.fragments = [payload]
  }
}

/**
 * Bridges one tenant's `cua-driver` calls to the desktop client that member
 * keeps connected. One live client per team; a newer connection replaces it.
 */
export class DesktopBridge {
  /** WebSocket path this bridge owns, including the public mount prefix. */
  readonly bridgePath: string
  /** HTTP path the tenant wrapper posts to, including the public mount prefix. */
  readonly execPath: string
  private readonly options: DesktopBridgeOptions
  private readonly timeoutMs: number
  private readonly secretPath: string
  private readonly auditPath: string
  private readonly peers = new Map<string, WebSocketPeer>()
  private readonly pending = new Map<string, PendingCall>()
  private readonly heartbeat: ReturnType<typeof setInterval>
  private secret: Buffer | undefined
  private closed = false

  /**
   * @param options - catalog, authentication, and socket settings.
   */
  constructor(options: DesktopBridgeOptions) {
    this.options = options
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.bridgePath = `${options.publicPathPrefix}${DESKTOP_BRIDGE_PATH}`
    this.execPath = `${options.publicPathPrefix}${DESKTOP_EXEC_PATH}`
    this.secretPath = join(options.dataDir, SECRET_FILE)
    this.auditPath = join(options.dataDir, AUDIT_FILE)
    this.heartbeat = setInterval(() => { this.sweep() }, HEARTBEAT_MS)
    this.heartbeat.unref()
  }

  /** Whether one team currently has a desktop client attached. */
  connected(teamId: string): boolean {
    return this.peers.has(teamId)
  }

  /** Drop every socket and fail every waiting call. */
  close(): void {
    if (this.closed) return
    this.closed = true
    clearInterval(this.heartbeat)
    for (const peer of this.peers.values()) peer.close()
    this.peers.clear()
    this.failPending(undefined, new Error('desktop bridge is closing'))
  }

  /**
   * Accept one desktop client socket.
   * @param request - upgrade request carrying the console session cookie.
   * @param socket - raw socket the webserver handed over.
   * @param head - bytes already read past the request headers.
   */
  async handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    if (this.closed) {
      rejectUpgrade(socket, 400, 'desktop bridge is closed')
      return
    }
    const url = new URL(request.url ?? '/', 'http://bridge.invalid')
    const team = await this.teamForSocket(request, url)
    if (team === undefined) {
      rejectUpgrade(socket, 401, 'desktop bridge authentication required')
      return
    }
    const key = requestHeader(request, 'sec-websocket-key')
    if (key === undefined || key === '') {
      rejectUpgrade(socket, 400, 'missing sec-websocket-key')
      return
    }
    const accept = createHash('sha1').update(`${key}${WEBSOCKET_GUID}`).digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'upgrade: websocket\r\nconnection: Upgrade\r\n'
      + `sec-websocket-accept: ${accept}\r\n\r\n`,
    )
    const peer: WebSocketPeer = new WebSocketPeer(
      socket,
      (text) => { this.onPeerText(team, text) },
      () => { this.dropPeer(team, peer) },
    )
    this.replacePeer(team, peer)
    if (head.byteLength > 0) peer.push(head)
  }

  /**
   * Answer one wrapper call by asking the attached desktop client.
   * @param request - POST body `{argv: string[]}` plus bridge headers.
   * @param response - console response receiving `{code,stdout,stderr}`.
   */
  async handleExec(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      if (request.method !== 'POST') throw new HttpError(405, '驱动调用只接受 POST', 'method_not_allowed')
      const team = await this.teamForExec(request)
      const argv = parseExecBody(await readBody(request, MAX_EXEC_BODY_BYTES, '驱动调用请求体过大'))
      const peer = this.peers.get(team.id)
      if (peer === undefined) {
        sendJson(response, 503, { code: 'desktop_offline', message: OFFLINE_MESSAGE })
        return
      }
      if (!(await peer.probe(PROBE_MS))) {
        this.dropPeer(team, peer)
        sendJson(response, 503, { code: 'desktop_offline', message: OFFLINE_MESSAGE })
        return
      }
      const startedAt = Date.now()
      let result: ExecResult
      try {
        result = await this.call(team.id, peer, argv)
      } catch (error) {
        if (error instanceof HttpError && error.code === 'desktop_offline') {
          this.dropPeer(team, peer)
          sendJson(response, 503, { code: 'desktop_offline', message: OFFLINE_MESSAGE })
          return
        }
        throw error
      }
      this.audit(team, argv, startedAt, result.code)
      sendJson(response, 200, result)
    } catch (error) {
      if (error instanceof HttpError) {
        sendError(response, error.status, error.message, error.code)
        return
      }
      this.options.logger?.warn(error instanceof Error ? error : new Error(String(error)))
      if (!response.headersSent) sendError(response, 500, '驱动桥处理失败', 'internal_error')
      else response.destroy()
    }
  }

  private replacePeer(team: TeamRecord, peer: WebSocketPeer): void {
    const existing = this.peers.get(team.id)
    if (existing !== undefined && existing !== peer) existing.close()
    this.failPending(team.id, desktopOffline())
    this.peers.set(team.id, peer)
  }

  private dropPeer(team: TeamRecord, peer: WebSocketPeer): void {
    if (this.dropPeerFor(team.id, peer)) {
      this.options.logger?.info(`enterprise desktop bridge: ${team.slug} client detached`)
    }
  }

  private dropPeerFor(teamId: string, peer: WebSocketPeer): boolean {
    if (this.peers.get(teamId) !== peer) return false
    this.peers.delete(teamId)
    this.failPending(teamId, desktopOffline())
    peer.close()
    return true
  }

  private onPeerText(team: TeamRecord, text: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(text) as unknown
    } catch {
      return
    }
    if (!isRecord(parsed)) return
    if (parsed.type === 'hello') {
      const os = typeof parsed.os === 'string' ? parsed.os : 'unknown'
      const cua = typeof parsed.cua === 'string' ? parsed.cua : 'unknown'
      this.options.logger?.info(`enterprise desktop bridge: ${team.slug} client attached (${os}, cua ${cua})`)
      return
    }
    if (parsed.type !== 'result' || typeof parsed.id !== 'string') return
    const waiting = this.pending.get(parsed.id)
    if (waiting === undefined || waiting.teamId !== team.id) return
    this.pending.delete(parsed.id)
    try {
      waiting.settle(parseResult(parsed))
    } catch (error) {
      waiting.fail(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private call(teamId: string, peer: WebSocketPeer, argv: readonly string[]): Promise<ExecResult> {
    if (peer.isClosed()) throw desktopOffline()
    if (this.pending.size >= MAX_PENDING_CALLS) {
      throw new HttpError(429, '本机操作排队过多，请稍后重试', 'desktop_busy')
    }
    const id = randomUUID()
    return new Promise<ExecResult>((resolve, reject) => {
      // eslint-disable-next-line prefer-const -- assigned after the closure that reads it
      let timer: ReturnType<typeof setTimeout>
      // eslint-disable-next-line prefer-const -- assigned after the closure that reads it
      let guard: ReturnType<typeof setInterval> | undefined
      let settled = false
      const finish = (result: ExecResult | undefined, error: Error | undefined): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (guard !== undefined) clearInterval(guard)
        if (error !== undefined) reject(error)
        else if (result !== undefined) resolve(result)
      }
      timer = setTimeout(() => {
        this.pending.delete(id)
        finish(undefined, new HttpError(504, '本机客户端响应超时', 'desktop_timeout'))
      }, this.timeoutMs)
      timer.unref()
      this.pending.set(id, {
        teamId,
        settle: (result) => { finish(result, undefined) },
        fail: (error) => { finish(undefined, error) },
      })
      try {
        peer.send({ type: 'exec', id, argv, timeoutMs: this.timeoutMs })
      } catch {
        this.pending.delete(id)
        finish(undefined, desktopOffline())
        return
      }
      // A client killed mid-call keeps its socket in the kernel; ping it so the
      // wrapper learns `desktop_offline` in seconds instead of waiting for FIN.
      guard = setInterval(() => {
        void peer.probe(PROBE_MS).then((alive) => {
          if (alive || settled) return
          this.pending.delete(id)
          this.dropPeerFor(teamId, peer)
          finish(undefined, desktopOffline())
        })
      }, PROBE_MS)
      guard.unref()
    })
  }

  private failPending(teamId: string | undefined, error: Error): void {
    for (const [id, waiting] of this.pending) {
      if (teamId !== undefined && waiting.teamId !== teamId) continue
      this.pending.delete(id)
      waiting.fail(error)
    }
  }

  private sweep(): void {
    for (const [teamId, peer] of this.peers) {
      if (peer.stale()) {
        this.peers.delete(teamId)
        peer.close()
        this.failPending(teamId, desktopOffline())
        continue
      }
      peer.ping()
    }
  }

  private audit(team: TeamRecord, argv: readonly string[], startedAt: number, code: number): void {
    const line = `${JSON.stringify({
      at: new Date().toISOString(),
      team: team.id,
      tool: argv[1] ?? '',
      code,
      durationMs: Date.now() - startedAt,
    })}\n`
    void mkdir(this.options.dataDir, { recursive: true })
      .then(() => appendFile(this.auditPath, line, { mode: 0o600 }))
      .catch((error: unknown) => {
        this.options.logger?.warn(error instanceof Error ? error : new Error(String(error)))
      })
  }

  private teamForSocket(request: IncomingMessage, url: URL): Promise<TeamRecord | undefined> {
    const session = this.options.authenticate(request)
    if (session !== undefined) return Promise.resolve(this.activeTeam(session.user.teamId))
    const token = url.searchParams.get('token') ?? ''
    const teamId = url.searchParams.get('team') ?? ''
    if (token === '' || teamId === '') return Promise.resolve(undefined)
    return this.teamForToken(teamId, token)
  }

  private async teamForExec(request: IncomingMessage): Promise<TeamRecord> {
    const key = requestHeader(request, 'x-bridge-team') ?? ''
    const token = requestHeader(request, 'x-bridge-token') ?? ''
    if (key === '' || token === '') throw new HttpError(401, '缺少驱动桥凭据', 'bridge_unauthorized')
    const team = await this.teamForToken(key, token)
    if (team === undefined) throw new HttpError(401, '驱动桥凭据无效', 'bridge_unauthorized')
    return team
  }

  private async teamForToken(key: string, token: string): Promise<TeamRecord | undefined> {
    const data = this.options.store.snapshot()
    const team = data.teams.find(candidate => candidate.id === key || candidate.slug === key)
    if (team === undefined || team.status !== 'active') return undefined
    const expected = await this.tokenFor(team.id)
    const actual = Buffer.from(token, 'utf8')
    const wanted = Buffer.from(expected, 'utf8')
    if (actual.byteLength !== wanted.byteLength || !timingSafeEqual(actual, wanted)) return undefined
    return team
  }

  private activeTeam(teamId: string | undefined): TeamRecord | undefined {
    if (teamId === undefined || teamId === '') return undefined
    const team = this.options.store.snapshot().teams.find(candidate => candidate.id === teamId)
    return team !== undefined && team.status === 'active' ? team : undefined
  }

  private async tokenFor(teamId: string): Promise<string> {
    const secret = await this.loadSecret()
    return createHmac('sha256', secret).update(`desktop-bridge.${teamId}`).digest('hex').slice(0, 32)
  }

  private async loadSecret(): Promise<Buffer> {
    if (this.secret !== undefined) return this.secret
    try {
      const text = (await readFile(this.secretPath, 'utf8')).trim()
      if (text.length >= 64) {
        this.secret = Buffer.from(text, 'hex')
        return this.secret
      }
    } catch {
      // First boot: the secret is created below.
    }
    const secret = createHash('sha256')
      .update(randomUUID())
      .update(String(Date.now()))
      .digest()
    await mkdir(this.options.dataDir, { recursive: true })
    await writeFile(this.secretPath, secret.toString('hex'), { mode: 0o600 })
    this.secret = secret
    return secret
  }
}
