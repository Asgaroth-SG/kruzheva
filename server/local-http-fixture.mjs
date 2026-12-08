import { request } from 'node:http'
import { isIP } from 'node:net'

// Exercise distinct local connections without fabricating proxy headers.
export function localJsonRequest(url, { localAddress = '127.0.0.1', method = 'GET', headers = {}, body } = {}) {
  const target = new URL(url)
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' ||
      isIP(localAddress) !== 4 || !localAddress.startsWith('127.')) {
    throw Error('This fixture requires loopback addresses')
  }
  const bytes = body === undefined ? undefined : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(target, { method, localAddress, agent: false, headers: {
      ...headers, ...(bytes === undefined ? {} : { 'Content-Length': Buffer.byteLength(bytes) }),
    } }, response => {
      let result = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { result += chunk })
      response.on('error', reject)
      response.on('end', () => {
        try { resolve({ status: response.statusCode, body: JSON.parse(result) }) }
        catch (error) { reject(error) }
      })
    })
    req.setTimeout(8000, () => req.destroy(new Error('Local JSON fixture timeout')))
    req.on('error', reject)
    req.end(bytes)
  })
}
