export async function* sseEvents(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let boundary;
    while ((boundary = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, boundary).replace(/\r$/, ''); buffer = buffer.slice(boundary + 1);
      if (line.startsWith('data:')) { const text = line.slice(5).trim(); if (text && text !== '[DONE]') yield JSON.parse(text); }
    }
  }
  buffer += decoder.decode();
  if (buffer.startsWith('data:')) { const text = buffer.slice(5).trim(); if (text && text !== '[DONE]') yield JSON.parse(text); }
}
// Only extract images from output payloads, never node inputs (which contain the source image).
export function findImages(value, found = new Set(), depth = 0) {
  if (!value || depth > 12) return found;
  if (typeof value === 'string') {
    for (const match of value.matchAll(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/g)) found.add(match[1]);
    for (const match of value.matchAll(/https?:\/\/[^\s<>"'\\)\]]+/g)) {
      if (/\.(png|jpe?g|webp)(?:\?|$)|\/files\/tools\/|\/image(?:s)?\//i.test(match[0])) found.add(match[0].replace(/&amp;/g, '&'));
    }
    if (/^[\s]*[\[{]/.test(value)) { try { findImages(JSON.parse(value), found, depth + 1); } catch {} }
  } else if (Array.isArray(value)) value.forEach(v => findImages(v, found, depth + 1));
  else if (typeof value === 'object') {
    if ((value.type === 'image' || String(value.mime_type || '').startsWith('image/')) && value.url) found.add(value.url);
    for (const [key, nested] of Object.entries(value)) {
      if (/^(image_url|image_urls|download_url|output_url)$/.test(key) && typeof nested === 'string' && /^https?:/.test(nested)) found.add(nested);
      findImages(nested, found, depth + 1);
    }
  }
  return found;
}
