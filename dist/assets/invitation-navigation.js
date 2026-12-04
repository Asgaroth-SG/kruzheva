const previewKey = 'kruzheva-opened-invitation-v1'

export function openLocalInvitation(ticket, event, server) {
  const { id, title, date, time, venue, theme } = event
  sessionStorage.setItem(previewKey, JSON.stringify({
    ticket,
    server,
    event: {
      id, title, date, time, venue: { name: venue?.name },
      theme: {
        background: theme?.background,
        accent: theme?.accent,
        font: theme?.font,
        fontData: theme?.font === 'custom' ? theme.fontData : undefined,
        poster: theme?.poster,
        photoPosition: theme?.photoPosition,
      },
    },
  }))
  location.assign('./invitation.html#local')
}

export function readLocalInvitation() {
  return JSON.parse(sessionStorage.getItem(previewKey) || 'null')
}

