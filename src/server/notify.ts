// Sends a form notice to the site owner's inbox through the ludarium-notify
// Worker (workers/notify/), bound to the Pages project as NOTIFY. Pages
// Functions cannot send email themselves; the Worker can, through Cloudflare
// Email Routing, and only to the owner's verified address.

export interface NotifyBinding {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

export interface Notice {
  subject: string;
  text: string;
  /** The person who filled out the form, so replying goes straight to them. */
  replyTo?: string;
  /** One file to attach, up to about 5 MB (a resume from /careers/). */
  attachment?: { filename: string; contentType: string; base64: string };
}

export interface NoticeResult {
  /** The Worker accepted the notice and sent the email. */
  sent: boolean;
  /** The Worker confirmed it attached the file. False when there was none to attach. */
  attached: boolean;
}

/**
 * Sends the notice and says whether the attachment went with it. A Worker
 * deployed before attachments existed sends the email without the file and
 * does not say `attached`, so a caller with a file must check. Never throws.
 */
export async function sendNotice(binding: NotifyBinding | undefined, notice: Notice): Promise<NoticeResult> {
  const failed = { sent: false, attached: false };
  if (!binding) {
    console.error('Form notices need the NOTIFY service binding (ludarium-notify)');
    return failed;
  }
  try {
    const res = await binding.fetch('https://notify/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(notice),
    });
    if (!res.ok) {
      console.error('ludarium-notify refused the notice', res.status, await res.text());
      return failed;
    }
    const data = (await res.json().catch(() => null)) as { attached?: unknown } | null;
    return { sent: true, attached: data?.attached === true };
  } catch (err) {
    console.error('ludarium-notify could not be reached', err);
    return failed;
  }
}

/** True when the Worker accepted the notice. Never throws. */
export async function notify(binding: NotifyBinding | undefined, notice: Notice): Promise<boolean> {
  return (await sendNotice(binding, notice)).sent;
}
