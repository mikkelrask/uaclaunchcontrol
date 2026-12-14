/** The same readable slug is used in protocol save folders and config filenames. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

export function protocolFileSlug(title: string): string {
  const slug = slugify(title).slice(0, 100).replace(/-$/, '') || 'protocol'
  return /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(slug) ? `protocol-${slug}` : slug
}
