import nodemailer from 'nodemailer';

export function createMailer(env = process.env) {
  if (!env.SMTP_USER && !env.SMTP_PASS && !env.APP_BASE_URL) return null;
  if (!env.SMTP_USER || !env.SMTP_PASS || !env.APP_BASE_URL) {
    throw new Error('Set SMTP_USER, SMTP_PASS and APP_BASE_URL for password recovery.');
  }
  const base = new URL(env.APP_BASE_URL);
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
  const port = Number(env.SMTP_PORT || 465);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMTP_PORT.');
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  return {
    async sendPasswordReset({ to, token }) {
      const link = new URL('/reset-password', base);
      link.searchParams.set('token', token);
      const safeLink = link.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
      await transport.sendMail({
        from: { name: 'Parcel', address: env.SMTP_USER },
        to,
        subject: 'Parcel · 重設你的密碼',
        text: `你已申請重設 Parcel 帳戶密碼。\n\n請在 15 分鐘內開啟以下連結，設定新密碼。連結只可使用一次。\n${link.href}\n\n如非本人申請，可以忽略這封郵件。`,
        html: `<div style="font-family:Arial,sans-serif;color:#182d2a;line-height:1.7;max-width:520px;margin:auto;padding:24px">
          <h2 style="color:#176b52">parcel.</h2><h1 style="font-size:24px">重設你的密碼</h1>
          <p>你已申請重設 Parcel 帳戶密碼。請在 <strong>15 分鐘內</strong>設定新密碼，連結只可使用一次。</p>
          <p style="margin:28px 0"><a href="${safeLink}" style="display:inline-block;background:#176b52;color:#fff;padding:12px 24px;border-radius:7px;text-decoration:none">重設密碼</a></p>
          <p>如按鈕無法開啟，可複製以下連結到瀏覽器。</p><p style="word-break:break-all">${safeLink}</p>
          <p style="color:#60736b">如非本人申請，可以忽略這封郵件。</p></div>`,
      });
    },
  };
}
