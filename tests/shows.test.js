import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/shows.js';

test('only publish approved fields and redact private bookings before JSON', async t => {
  const previous = process.env.KOSI_SHOWS_ICAL_URL;
  const original = global.fetch;
  t.after(() => {
    global.fetch = original;
    if (previous === undefined) delete process.env.KOSI_SHOWS_ICAL_URL;
    else process.env.KOSI_SHOWS_ICAL_URL = previous;
  });
  const calendar = 'c_3231aec9f19573bc7ebcd3076d4b046992f6a2f10aff656b0f45f7a09fe3980d%40group.calendar.google.com';
  process.env.KOSI_SHOWS_ICAL_URL = 'https://calendar.google.com/calendar/ical/' + calendar + '/private-test/basic.ics';
  const event = title => [
    'BEGIN:VEVENT', 'SUMMARY:' + title, 'LOCATION:Secret address',
    'DESCRIPTION:https://example.org/invite', 'ATTENDEE:mailto:client@example.org',
    'DTSTART;VALUE=DATE:20270121', 'DTEND;VALUE=DATE:20270123', 'END:VEVENT'
  ];
  global.fetch = async () => new Response(['BEGIN:VCALENDAR','VERSION:2.0',
    ...event('[Private] Client name'), ...event('Unmarked hold'),
    ...event('[Public] Show'), 'END:VCALENDAR'].join('\r\n'));
  const res = {
    setHeader() {},
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; }
  };
  await handler({}, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.data, [
    {date:'2027-01-21',endDate:'2027-01-22',venue:'Private Event'},
    {date:'2027-01-21',endDate:'2027-01-22',venue:'Show',location:'Secret address',url:'https://example.org/invite'}
  ]);
});
