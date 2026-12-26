import { randomUUID } from 'node:crypto';

const MAX_BODY_BYTES = 16000;
const EMAIL = /^[^\s@<>(),;:\\"\[\]\x00-\x1f\x7f]+@[^\s@<>(),;:\\"\[\]\x00-\x1f\x7f]+\.[^\s@<>(),;:\\"\[\]\x00-\x1f\x7f]+$/;

function validate(body) {
  const limits = { name: 120, email: 180, event_type: 120, event_date: 80, message: 5000 };
  const fields = {};
  for (const [key, limit] of Object.entries(limits)) {
    if (typeof body[key] !== 'string') return null;
    const value = body[key].trim();
    if (!value || value.length > limit || /\x00/.test(value)) return null;
    if (key !== 'message' && /[\r\n\x00-\x1f\x7f]/.test(value)) return null;
    fields[key] = value;
  }
  return EMAIL.test(fields.email) ? fields : null;
}

// This is a per-instance burst guard. A distributed limit belongs in the host's
// firewall; serverless memory does not persist between instances or deploys.
function burstGuard() {
  const attempts = new Map();
  return (ip) => {
    const now = Date.now();
    for (const [key, entry] of attempts) {
      if (entry.expires <= now) attempts.delete(key);
    }
    const entry = attempts.get(ip) || { count: 0, expires: now + 600000 };
    if (entry.count >= 5 || (!attempts.has(ip) && attempts.size >= 10000)) return false;
    entry.count += 1;
    attempts.set(ip, entry);
    return true;
  };
}

export function createBookingHandler({ sendMail, env = process.env, log = console.error } = {}) {
  const allowAttempt = burstGuard();
  return async function booking(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (status, message) => res.status(status).json({ success: false, message });

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return reply(405, 'Use POST to submit an inquiry.');
    }
    const allowedOrigins = new Set(['https://itskosi.com', 'https://www.itskosi.com']);
    if (env.VERCEL_ENV !== 'production' && env.VERCEL_URL) {
      allowedOrigins.add(`https://${env.VERCEL_URL}`);
    }
    if (env.NODE_ENV !== 'production' && !env.VERCEL) {
      allowedOrigins.add('http://127.0.0.1:3000');
      allowedOrigins.add('http://localhost:3000');
    }
    // Require the browser's same-site Origin. Do not add permissive CORS headers.
    if (!allowedOrigins.has(req.headers.origin)) return reply(403, 'Submit from ItsKosi.com.');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      return reply(415, 'Send JSON.');
    }
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) return reply(413, 'Inquiry is too long.');

    let body;
    try {
      // Vercel's lazy body parser may itself throw for malformed JSON.
      body = req.body;
      if (typeof body === 'string' || Buffer.isBuffer(body)) {
        if (Buffer.byteLength(body) > MAX_BODY_BYTES) return reply(413, 'Inquiry is too long.');
        body = JSON.parse(body.toString());
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, 'Invalid inquiry.');
      if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) return reply(413, 'Inquiry is too long.');
    } catch {
      return reply(400, 'Invalid inquiry.');
    }

    // Do not deliver obvious bot submissions to the inbox.
    if (typeof body._honey === 'string' && body._honey.trim()) return res.status(200).json({ success: true });
    const fields = validate(body);
    if (!fields) return reply(400, 'Check the required fields and email address.');
    // On Vercel this header is supplied by the trusted edge, rather than the client.
    const ip = req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    if (!allowAttempt(String(ip))) {
      res.setHeader('Retry-After', '600');
      return reply(429, 'Please wait before sending another inquiry.');
    }

    const id = randomUUID();
    try {
      if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) throw new Error('SMTP_NOT_CONFIGURED');
      const from = env.BOOKING_FROM || env.SMTP_USER;
      const to = env.BOOKING_TO || 'contact@itskosi.com';
      if (!EMAIL.test(from) || !EMAIL.test(to)) throw new Error('INVALID_MAIL_CONFIG');
      const receipt = await sendMail({
        from: { name: 'Kosi Bookings', address: from },
        to,
        replyTo: { name: fields.name, address: fields.email },
        subject: `New booking inquiry — ${fields.event_type} — ${fields.event_date}`,
        messageId: `<booking-${id}@itskosi.com>`,
        // Plain text preserves visitor content without interpreting HTML.
        text: [
          `Name: ${fields.name}`, `Email: ${fields.email}`,
          `Event Type: ${fields.event_type}`, `Event Date: ${fields.event_date}`,
          '', fields.message, '', `Inquiry ID: ${id}`, 'Submitted through ItsKosi.com',
        ].join('\n'),
      }, env);
      if (!receipt?.accepted?.length || receipt.rejected?.length) throw new Error('MAIL_NOT_ACCEPTED');
      return res.status(200).json({ success: true, id });
    } catch (error) {
      // Never log credentials or visitor messages, or return SMTP internals.
      log('Booking delivery failed', { id, code: error.code || 'DELIVERY_FAILED' });
      return reply(503, 'Unable to send right now. Please email contact@itskosi.com.');
    }
  };
}
