import { Agent } from 'undici'
import { lookup } from 'node:dns'
import { isIP, type LookupFunction } from 'node:net'
import { networkInterfaces } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import ipaddr from 'ipaddr.js'
import { z } from 'zod'
import type { Pool } from 'pg'
import { Problem } from '../core/config.ts'

export const services = {
  openai: { name: 'OpenAI', hosts: ['api.openai.com'], response: 240 },
  drive: { name: 'Google Диск', hosts: ['www.googleapis.com', 'oauth2.googleapis.com'], response: 90 },
  xai: { name: 'xAI · Grok', hosts: ['api.x.ai'], response: 30 },
}
export type Service = keyof typeof services
export const serviceId = z.enum(Object.keys(services) as [Service, ...Service[]])
export const settings = z
  .object({
    enabled: z.boolean(),
    profile: z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/),
    connect: z.int().min(1).max(60),
    response: z.int().min(1).max(600),
    retries: z.int().min(0).max(3),
  })
  .strict()
export function profiles(service: Service) {
  const result = new Map<string, string | undefined>([['system', undefined]])
  try {
    const config = JSON.parse(process.env.BYTE_NETWORK_PROFILES || '{}')
    for (const [name, ip] of Object.entries(config[service] ?? {}))
      if (
        name !== 'system' &&
        settings.shape.profile.safeParse(name).success &&
        typeof ip === 'string' &&
        isIP(ip)
      )
        result.set(name, ip)
  } catch {
    /* Неверная конфигурация не должна блокировать запуск сайта. */
  }
  return result
}
export const messages = {
  dns: 'DNS не определил адрес сервиса.',
  tcp: 'Не удалось установить или сохранить TCP-соединение.',
  tls: 'Ошибка TLS. Проверьте сертификат сервиса и время сервера.',
  timeout: 'Истекло время ожидания соединения или ответа.',
  profile: 'Выбранный сетевой профиль недоступен. Проверьте его на сервере.',
  auth: 'Ошибка авторизации API. Проверьте ключ или заново подключите аккаунт.',
  permission: 'Поставщик отказал в доступе. Проверьте разрешения.',
  region: 'Поставщик ограничил доступ для этого региона.',
  credits: 'Исчерпаны кредиты или платёжная квота API.',
  rate: 'Превышен лимит частоты запросов. Повторите позже.',
  server: 'Внутренняя ошибка внешнего сервиса.',
  blocked: 'Запрещён адрес назначения или перенаправление.',
  invalid: 'Неожиданный ответ API. Проверьте параметры запроса и выбранную модель.',
  disabled: 'Подключение отключено владельцем.',
}
export type Reason = keyof typeof messages
export class NetworkError extends Problem {
  reason: Reason
  uncertain: boolean
  constructor(reason: Reason, uncertain = false) {
    super(reason === 'disabled' ? 409 : 502, messages[reason])
    this.reason = reason
    this.uncertain = uncertain
  }
}
export function reasonFor(e: unknown): Reason {
  if (e instanceof NetworkError) return e.reason
  const err = e as { cause?: { code?: string }; code?: string; name?: string }
  const code = err?.cause?.code || err?.code || err?.name || ''
  if (/ENOTFOUND|EAI_|ENODATA|ESERVFAIL/.test(code)) return 'dns'
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ISSUER/.test(code)) return 'tls'
  if (/TIMEOUT|ETIMEDOUT|TimeoutError|AbortError/.test(code)) return 'timeout'
  if (/EADDRNOTAVAIL|ENODEV|EAFNOSUPPORT/.test(code)) return 'profile'
  if (code === 'BYTE_BLOCKED') return 'blocked'
  if (code === 'SyntaxError' || code === 'ZodError') return 'invalid'
  return 'tcp'
}
export function httpReason(status: number, body: string): Reason {
  if (status >= 300 && status < 400) return 'blocked'
  if (status === 504) return 'timeout'
  if (status >= 500) return 'server'
  if (status === 408) return 'timeout'
  if (
    /unsupported_country_region_territory|region_not_supported|unsupported (country|region)|country, region|location_not_supported|user location is not supported/i.test(
      body,
    ) ||
    status === 451
  )
    return 'region'
  if (
    /insufficient_quota|billing_hard_limit|credits? (exhausted|depleted)|insufficient credits|credit_balance_too_low|out of credits/i.test(
      body,
    ) ||
    status === 402
  )
    return 'credits'
  if (status === 429 || /rateLimitExceeded|userRateLimitExceeded|rate_limit_exceeded/i.test(body))
    return 'rate'
  if (status === 401 || /invalid_grant|invalid_client|invalid_api_key/i.test(body)) return 'auth'
  if (status === 403) return 'permission'
  return 'invalid'
}

export function publicIP(address: string) {
  if (!isIP(address)) return false
  const ip = ipaddr.process(address)
  return (
    ip.range() === 'unicast' &&
    (ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::') as ipaddr.IPv6, 3))
  )
}
// Фильтруем непосредственно в lookup сокета, без повторного DNS-разрешения.
const safeLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0)
    const allowed = addresses.filter((a) => publicIP(a.address))
    if (!allowed.length) return callback(Object.assign(new Error(), { code: 'BYTE_BLOCKED' }), '', 0)
    if (options.all) return callback(null, allowed)
    callback(null, allowed[0].address, allowed[0].family)
  })
}
export async function configuration(db: Pool, owner: number, service: Service) {
  const row = (
    await db.query(
      `SELECT c.*,p.prefs->'enabled' ai FROM (VALUES(1)) dummy
 LEFT JOIN api_connections c ON c.owner_id=$1 AND c.service=$2
 LEFT JOIN studio_preferences p ON p.owner_id=$1`,
      [owner, service],
    )
  ).rows[0]
  const config = settings.parse({
    connect: 10,
    response: services[service].response,
    retries: 0,
    profile: 'system',
    enabled: service === 'drive',
    ...row.settings,
    ...(service === 'openai' ? { enabled: row.ai === true } : {}),
  })
  return {
    config,
    checked: row.checked,
    succeeded: row.succeeded,
    latency: row.latency,
    failure: row.failure,
    errors: row.errors ?? [],
  }
}
export function localAddress(service: Service, name: string) {
  const list = profiles(service)
  const address = list.get(name)
  if (
    !list.has(name) ||
    (address &&
      !Object.values(networkInterfaces())
        .flat()
        .some((x) => x?.address === address))
  )
    throw new NetworkError('profile')
  return address
}
export class Connection {
  db: Pool
  owner: number
  service: Service
  config: z.infer<typeof settings>
  constructor(db: Pool, owner: number, service: Service, config: z.infer<typeof settings>) {
    this.db = db
    this.owner = owner
    this.service = service
    this.config = config
  }
  async record(failure: Reason | null, ms: number, check: boolean) {
    if (!check && !failure) return
    const error = failure
      ? JSON.stringify([{ at: new Date().toISOString(), reason: failure, profile: this.config.profile }])
      : '[]'
    await this.db.query(
      `INSERT INTO api_connections(owner_id,service,checked,succeeded,latency,failure,errors)
    VALUES($1,$2,now(),CASE WHEN $3::text IS NULL THEN now() END,$4,$3,$5::jsonb)
    ON CONFLICT(owner_id,service) DO UPDATE SET checked=now(),succeeded=coalesce(excluded.succeeded,api_connections.succeeded),
    latency=excluded.latency,failure=excluded.failure,errors=coalesce((SELECT jsonb_agg(value ORDER BY n) FROM jsonb_array_elements(excluded.errors||api_connections.errors) WITH ORDINALITY AS e(value,n) WHERE n<=8),'[]')
    WHERE coalesce(api_connections.settings->>'profile','system')=$6`,
      [this.owner, this.service, failure, ms, error, this.config.profile],
    )
  }
  async run<T>(work: () => Promise<T>, check = false) {
    const start = performance.now()
    try {
      const result = await work()
      if (check) await this.record(null, Math.round(performance.now() - start), true)
      return result
    } catch (e) {
      if (e instanceof Problem && !(e instanceof NetworkError)) throw e
      const err = e instanceof NetworkError ? e : new NetworkError(reasonFor(e), true)
      if (err.reason !== 'disabled')
        await this.record(err.reason, Math.round(performance.now() - start), check).catch(() => {})
      throw err
    }
  }
  async request(url: string, init: RequestInit = {}, probe = false) {
    const target = new URL(url)
    if (
      target.protocol !== 'https:' ||
      target.port ||
      target.username ||
      target.password ||
      !services[this.service].hosts.includes(target.hostname)
    )
      throw new NetworkError('blocked')
    const { connect, response, retries, profile, enabled } = this.config
    if (!enabled && !probe) throw new NetworkError('disabled')
    const source = localAddress(this.service, profile)
    const safe = (init.method ?? 'GET') === 'GET' && !init.body
    for (let i = 0; ; i++) {
      const agent = new Agent({
        localAddress: source,
        autoSelectFamily: !source,
        connect: {
          timeout: connect * 1000,
          rejectUnauthorized: true,
          lookup: safeLookup,
          ...(source ? { family: isIP(source) } : {}),
        },
        headersTimeout: response * 1000,
        bodyTimeout: response * 1000,
      })
      // Бюджет ответа начинается после TLS, у каждой попытки отдельный сокет.
      const controller = new AbortController()
      const expired = () => controller.abort(new DOMException('Timeout', 'TimeoutError'))
      let timer = setTimeout(expired, (connect + response) * 1000).unref()
      agent.once('connect', () => {
        clearTimeout(timer)
        timer = setTimeout(expired, response * 1000).unref()
      })
      const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal
      try {
        const options: RequestInit & { dispatcher: Agent } = {
          ...init,
          signal,
          redirect: 'manual',
          dispatcher: agent,
        }
        const r = await fetch(url, options)
        if (r.ok) return r
        let text = ''
        try {
          const reader = r.body?.getReader()
          if (reader) {
            try {
              const decoder = new TextDecoder()
              let remaining = 8192
              while (remaining > 0) {
                const { value, done } = await reader.read()
                if (done) break
                text += decoder.decode(value.subarray(0, remaining), { stream: true })
                remaining -= value.length
              }
              text += decoder.decode()
            } finally {
              await reader.cancel()
            }
          }
        } catch {}
        throw new NetworkError(
          httpReason(r.status, text),
          !safe && (r.status >= 500 || r.status === 408),
        )
      } catch (e) {
        if (init.signal?.aborted) throw new Problem(409, 'Операция остановлена')
        const fault = e instanceof NetworkError ? e : new NetworkError(reasonFor(e), !safe)
        if (
          !safe ||
          init.signal?.aborted ||
          i >= retries ||
          !['dns', 'tcp', 'timeout', 'server'].includes(fault.reason)
        )
          throw fault
      } finally {
        void agent
          .close()
          .catch(() => {})
          .finally(() => clearTimeout(timer))
      }
      await delay(200 * 2 ** i, undefined, { signal: init.signal ?? undefined })
    }
  }
}
export async function connection(db: Pool, owner: number, service: Service) {
  return new Connection(db, owner, service, (await configuration(db, owner, service)).config)
}
