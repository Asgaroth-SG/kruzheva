// Shared by the organizer, public renderers and workspace validation.
export function vkContactUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return ''
  const input = value.trim()
  if (!/^https:\/\/(?:vk\.com|vk\.ru)\//i.test(input) || /[\u0000-\u0020\u007f\\]/.test(input)) return ''
  try {
    const url = new URL(input)
    return url.protocol === 'https:' && ['vk.com', 'vk.ru'].includes(url.hostname) &&
      !url.username && !url.password && !url.port ? input : ''
  } catch {
    return ''
  }
}

function inlineMedia(value, limit, pattern) {
  return typeof value === 'string' && value.length <= limit && pattern.test(value) ? value : ''
}

export function eventPosterData(value) {
  return inlineMedia(value, 22_000_000, /^data:image\/(?:webp|jpeg|png);base64,[a-z0-9+/]+={0,2}$/i)
}

export function eventFontData(value) {
  // FileReader may supply an empty MIME type or octet-stream.
  return inlineMedia(value, 2_001_000, /^data:(?:font\/[a-z\d.+-]+|application\/(?:octet-stream|font-[a-z\d.+-]+|x-font-[a-z\d.+-]+|vnd\.ms-opentype))?;base64,[a-z0-9+/]+={0,2}$/i)
}
