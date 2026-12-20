export async function fingerprint (publicKey) {
  if (!publicKey) return null
  const spki = Uint8Array.from(atob(publicKey), c => c.charCodeAt(0))
  const hash = await crypto.subtle.digest('SHA-256', spki)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0'))
    .join('').toUpperCase().match(/.{8}/g).join(' ')
}

export async function verifyMembers (account, members) {
  for (const [id, member] of Object.entries(members)) {
    const value = await fingerprint(member.public_key)
    if (!value) throw new Error('Missing member key')
    const name = `chat.peer.${account}.${id}`
    const previous = localStorage.getItem(name)
    if (previous && previous !== value && !window.confirm(
      `The encryption key for ${member.username} changed. Confirm the new fingerprint in person or by phone before accepting.\n\nPrevious\n${previous}\n\nNew\n${value}\n\nAccept this key?`
    )) throw new Error('Encryption key change declined')
    localStorage.setItem(name, value)
  }
}
