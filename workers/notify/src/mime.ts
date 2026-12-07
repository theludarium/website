// Builds an email as raw MIME, the format Cloudflare's send_email binding
// takes. No dependency: a notice is one plain-text part, plus one attached
// file when a form sends one (a resume from /careers/).

export interface Attachment {
  filename: string;
  contentType: string;
  /** The file's bytes, base64 encoded. */
  base64: string;
}

export interface Notice {
  from: string;
  fromName: string;
  to: string;
  subject: string;
  text: string;
  replyTo?: string | null;
  messageDomain: string;
  attachment?: Attachment | null;
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const CONTENT_TYPE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** 5 MiB of file is about 7 million base64 characters. */
export const MAX_ATTACHMENT_BASE64 = 7_000_000;

export const isEmail = (value: unknown): value is string => typeof value === 'string' && value.length <= 254 && EMAIL.test(value);

export function isAttachment(value: unknown): value is Attachment {
  if (!value || typeof value !== 'object') return false;
  const { filename, contentType, base64: data } = value as Record<string, unknown>;
  return (
    typeof filename === 'string' &&
    filename.trim().length > 0 &&
    filename.length <= 200 &&
    typeof contentType === 'string' &&
    contentType.length <= 120 &&
    CONTENT_TYPE.test(contentType) &&
    typeof data === 'string' &&
    data.length > 0 &&
    data.length <= MAX_ATTACHMENT_BASE64 &&
    data.length % 4 === 0 &&
    BASE64.test(data)
  );
}

const base64 = (value: string) => {
  let binary = '';
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** RFC 2047 encoded word, so names like Pokémon survive in the subject. */
export const encodeHeader = (value: string) => {
  const clean = value.replace(/[\r\n]+/g, ' ').trim();
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${base64(clean)}?=`;
};

/**
 * A file name that is safe inside a quoted header value: no path, no quotes,
 * no control characters, plain ASCII. Accented letters lose their accents.
 */
export const safeFilename = (value: string) => {
  const name = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[^A-Za-z0-9._ '-]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')
    .trim()
    .slice(0, 100);
  return name || 'attachment';
};

const wrap = (value: string, width = 76) => value.match(new RegExp(`.{1,${width}}`, 'g'))?.join('\r\n') ?? '';

export function buildMime(n: Notice, now = new Date(), id: string = crypto.randomUUID()): string {
  if (!isEmail(n.from) || !isEmail(n.to)) throw new Error('Bad from or to address');
  if (n.attachment && !isAttachment(n.attachment)) throw new Error('Bad attachment');
  const headers = [
    `From: ${encodeHeader(n.fromName)} <${n.from}>`,
    `To: <${n.to}>`,
    ...(n.replyTo && isEmail(n.replyTo) ? [`Reply-To: <${n.replyTo}>`] : []),
    `Subject: ${encodeHeader(n.subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}@${n.messageDomain}>`,
    'MIME-Version: 1.0',
  ];
  const textPart = [
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(base64(n.text.replace(/\r?\n/g, '\r\n'))),
  ];
  if (!n.attachment) return `${[...headers, ...textPart].join('\r\n')}\r\n`;

  // Base64 never holds a hyphen, so no line of either part can match the boundary.
  const boundary = `=_ludarium_${id.replace(/[^A-Za-z0-9]/g, '')}`;
  const filename = safeFilename(n.attachment.filename);
  return (
    [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      ...textPart,
      `--${boundary}`,
      `Content-Type: ${n.attachment.contentType}; name="${filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${filename}"`,
      '',
      wrap(n.attachment.base64),
      `--${boundary}--`,
    ].join('\r\n') + '\r\n'
  );
}
