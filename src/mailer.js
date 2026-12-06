import nodemailer from 'nodemailer';

const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

function parseBaseUrl(rawUrl) {
  const base = new URL(rawUrl);
  if (
    base.username ||
    base.password ||
    !(
      base.protocol === 'https:' ||
      (base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
    )
  ) {
    throw new Error('APP_BASE_URL must use HTTPS, or HTTP on localhost for development.');
  }
  return base;
}

function buildResetEmail(base, token) {
  const link = new URL('/reset-password', base);
  link.searchParams.set('token', token);
  const safeLink = link.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return {
    subject: 'Parcel · 重設你的密碼',
    text: `你已申請重設 Parcel 帳戶密碼。\n\n請在 15 分鐘內開啟以下連結，設定新密碼。連結只可使用一次。\n${link.href}\n\n如非本人申請，可以忽略這封郵件。`,
    html: `<div style="font-family:Arial,sans-serif;color:#182d2a;line-height:1.7;max-width:520px;margin:auto;padding:24px">
          <h2 style="color:#176b52">parcel.</h2><h1 style="font-size:24px">重設你的密碼</h1>
          <p>你已申請重設 Parcel 帳戶密碼。請在 <strong>15 分鐘內</strong>設定新密碼，連結只可使用一次。</p>
          <p style="margin:28px 0"><a href="${safeLink}" style="display:inline-block;background:#176b52;color:#fff;padding:12px 24px;border-radius:7px;text-decoration:none">重設密碼</a></p>
          <p>如按鈕無法開啟，可複製以下連結到瀏覽器。</p><p style="word-break:break-all">${safeLink}</p>
          <p style="color:#60736b">如非本人申請，可以忽略這封郵件。</p></div>`,
  };
}

export function createMailer(env = process.env, { fetchImpl = fetch } = {}) {
  const brevoApiKey = (env.BREVO_API_KEY || '').trim();
  const mailFrom = (env.MAIL_FROM || '').trim();
  const smtpUser = (env.SMTP_USER || '').trim();
  const smtpPass = env.SMTP_PASS || '';
  const appBaseUrl = (env.APP_BASE_URL || '').trim();

  if (!brevoApiKey && !mailFrom && !smtpUser && !smtpPass && !appBaseUrl) return null;

  if (brevoApiKey) {
    const senderEmail = mailFrom || smtpUser;
    if (!senderEmail || !appBaseUrl) {
      throw new Error(
        'Set BREVO_API_KEY, MAIL_FROM (or SMTP_USER) and APP_BASE_URL for password recovery.',
      );
    }
    if (!EMAIL_PATTERN.test(senderEmail)) {
      throw new Error('MAIL_FROM must be a valid email address.');
    }
    const base = parseBaseUrl(appBaseUrl);

    return {
      async sendPasswordReset({ to, token }) {
        const email = buildResetEmail(base, token);
        const response = await fetchImpl(BREVO_API_URL, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'api-key': brevoApiKey,
          },
          body: JSON.stringify({
            sender: { name: 'Parcel', email: senderEmail },
            to: [{ email: to }],
            subject: email.subject,
            textContent: email.text,
            htmlContent: email.html,
          }),
          signal: AbortSignal.timeout(15000),
        });
        await Promise.resolve(response.body?.cancel?.()).catch(() => {});
        if (!response.ok) {
          const error = new Error(`Brevo API returned HTTP ${response.status}.`);
          error.code = `BREVO_HTTP_${response.status}`;
          throw error;
        }
      },
    };
  }

  if (!smtpUser || !smtpPass || !appBaseUrl) {
    if (mailFrom) {
      throw new Error('Set BREVO_API_KEY, MAIL_FROM and APP_BASE_URL for password recovery.');
    }
    throw new Error('Set SMTP_USER, SMTP_PASS and APP_BASE_URL for password recovery.');
  }
  const base = parseBaseUrl(appBaseUrl);
  const port = Number(env.SMTP_PORT || 465);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP_PORT.');
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: smtpUser, pass: smtpPass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  return {
    async sendPasswordReset({ to, token }) {
      const email = buildResetEmail(base, token);
      await transport.sendMail({
        from: { name: 'Parcel', address: smtpUser },
        to,
        subject: email.subject,
        text: email.text,
        html: email.html,
      });
    },
  };
}
