// Builds a ready-to-send email file (.eml) with the Excel schedule already attached.
// "X-Unsent: 1" tells Outlook to open it as a new message (not a received one),
// so she only has to check it and press Send. Nothing is sent by the app itself.
const crypto = require('crypto');

const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
// Header text with anything beyond plain ASCII (like an en dash) has to be encoded.
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const wrap76 = (b64) => b64.replace(/.{1,76}/g, '$&\r\n');
const isEmail = (s) => /^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$/.test(s);

function buildEml({ to = [], subject, body, attachment }) {
  const people = to.map(oneLine).filter(isEmail);
  const boundary = 'rct-' + crypto.randomBytes(12).toString('hex');
  const name = oneLine(attachment.name).replace(/"/g, '');
  const lines = [
    'X-Unsent: 1',
    ...(people.length ? [`To: ${people.join(', ')}`] : []),
    `Subject: ${header(oneLine(subject))}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(Buffer.from(String(body || '').replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64')),
    `--${boundary}`,
    `Content-Type: ${attachment.type}; name="${header(name)}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${header(name)}"`,
    '',
    wrap76(Buffer.from(attachment.data).toString('base64')),
    `--${boundary}--`,
    '',
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

module.exports = { buildEml, isEmail };
