import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/shows.js';

test('only publish approved fields and redact private bookings before JSON', async t => {
  const oldCities = process.env.KOSI_SHOW_CITIES;
  process.env.KOSI_SHOW_CITIES = JSON.stringify({'secret club':'Miami, FL'});
  t.after(() => {
    if (oldCities === undefined) delete process.env.KOSI_SHOW_CITIES;
    else process.env.KOSI_SHOW_CITIES = oldCities;
  });
  const previous = process.env.KOSI_SHOWS_ICAL_URL;
  const original = global.fetch;
  t.after(() => {
    global.fetch = original;
    if (previous === undefined) delete process.env.KOSI_SHOWS_ICAL_URL;
    else process.env.KOSI_SHOWS_ICAL_URL = previous;
  });
  const calendar = 'c_3231aec9f19573bc7ebcd3076d4b046992f6a2f10aff656b0f45f7a09fe3980d%40group.calendar.google.com';
  process.env.KOSI_SHOWS_ICAL_URL = 'https://calendar.google.com/calendar/ical/' + calendar + '/private-test/basic.ics';
  const event = (title, location = 'Secret address') => [
    'BEGIN:VEVENT', 'SUMMARY:' + title, 'LOCATION:' + location,
    'DESCRIPTION:https://example.org/invite', 'ATTENDEE:mailto:client@example.org',
    'DTSTART;VALUE=DATE:20270121', 'DTEND;VALUE=DATE:20270123', 'END:VEVENT'
  ];
  global.fetch = async () => new Response(['BEGIN:VCALENDAR','VERSION:2.0',
    ...event('[Private] Client name'), ...event('Unmarked hold'),
    ...event('[Public] Show'),
    ...event('[Public] Concert', String.raw`Club\, 123 Main St\, Suite 4\, Seattle\, WA 98101\, USA`),
    ...event('[Public] Festival', String.raw`123 Main St\nSouth Lake Tahoe\, CA 96150-1234`),
    ...event('[Public] Night', String.raw`123 Main St Seattle\, WA`),
    ...event('[Public] Local', String.raw`Seattle\, WA`),
    ...event('[Private] Client', String.raw`Seattle\, WA`),
    ...event('[Private] Client', String.raw`Club\, 123 Main St\, Seattle\, WA 98101\, USA`),
    ...event('[Public] Invite Only', 'Secret Club'),
    ...event('[Private] Client', 'Colombia'),
    ...event('[Public] DJ Set', 'Colombia'),
    ...event('[Public] DJ Set', 'Delirium Social Club'),
    ...event('[Public] Set', String.raw`Calle 12 #45\, Cartagena de Indias\, Bolívar\, Colombia`),
    ...event('[Public] Set', String.raw`Secret address\, 130001 Cartagena\, Colombia`),
    ...event('[Public] Set', String.raw`Secret address\, Colombia`),
    ...event('[Private] Client', 'Delirium Social Club'), 'END:VCALENDAR'].join('\r\n'));
  const res = {
    setHeader() {},
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; }
  };
  await handler({}, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.data.slice(2).map(show => show.location),
    ['Seattle, WA','South Lake Tahoe, CA','', 'Seattle, WA', 'Seattle, WA', 'Seattle, WA', 'Miami, FL', undefined, 'Colombia',
      'Cartagena, Colombia', 'Cartagena, Colombia', 'Cartagena, Colombia', 'Colombia', 'Cartagena, Colombia']);
  assert.equal(res.data.find(show => show.location === 'Cartagena, Colombia').timeZone, 'America/Bogota');
  assert.doesNotMatch(JSON.stringify(res.data), /Calle 12|130001|Delirium Social Club/);
  for (const show of res.data.filter(row => row.venue === 'Private Event')) {
    assert.deepEqual(show, {date:'2027-01-21',endDate:'2027-01-22',venue:'Private Event',
      ...(show.location ? {location: show.location} : {})});
  }
  assert.doesNotMatch(JSON.stringify(res.data), /Secret Club|Main St|Suite|98101|96150|Secret address|Client/);
  assert.deepEqual(res.data.slice(0,2), [
    {date:'2027-01-21',endDate:'2027-01-22',venue:'Private Event'},
    {date:'2027-01-21',endDate:'2027-01-22',venue:'Show',location:'',url:'https://example.org/invite'}
  ]);
});

test('ticket and details lines publish only the chosen link alongside private notes', async t => {
  const original = global.fetch;
  const previous = process.env.KOSI_SHOWS_ICAL_URL;
  t.after(() => {
    global.fetch = original;
    if (previous === undefined) delete process.env.KOSI_SHOWS_ICAL_URL;
    else process.env.KOSI_SHOWS_ICAL_URL = previous;
  });
  const calendar = 'c_3231aec9f19573bc7ebcd3076d4b046992f6a2f10aff656b0f45f7a09fe3980d%40group.calendar.google.com';
  process.env.KOSI_SHOWS_ICAL_URL = 'https://calendar.google.com/calendar/ical/' + calendar + '/private-test/basic.ics';
  const ticket = 'https://example.org/sale?a=1&b=2';
  const notes = 'Personal reminder: https://example.org/backstage';
  const entries = [
    ['[Public] Concert', notes + '\\nTickets: ' + ticket + '\\nCall client'],
    ['[Public] Free show', 'Details: https://example.org/show\\n' + notes],
    ['[Public] Rich text', '<div>tickets: <a href="https://example.org/sale?a=1&amp;b=2">Buy</a></div>' + notes],
    ['[Public] Domain', '1nemore.com'],
    ['[Public] Calendar formatting', '<div><a href="https://1nemore.com">1nemore.com</a><br></div>'],
    ['[Public] Ticket', 'Ticket: example.org/sale\\nCall client'],
    ['[Public] Plain host with notes', 'example.org/backstage\\nCall client'],
    ['[Public] Email', 'client@example.org'],
    ['[Public] Unmarked', notes + '\\n' + ticket],
    ['[Public] Unsafe', 'Tickets: javascript:alert(1)'],
    ['[Public] Ambiguous', 'Tickets: ' + ticket + '\\nDetails: https://example.org/show'],
    ['[Private] Client', 'Tickets: ' + ticket],
    ['[Public] Extra text', 'Tickets: ' + ticket + ' call client']
  ];
  const events = entries.flatMap(([title, description]) => [
    'BEGIN:VEVENT', 'SUMMARY:' + title, 'DESCRIPTION:' + description,
    'DTSTART;VALUE=DATE:20270121', 'END:VEVENT'
  ]);
  global.fetch = async () => new Response(['BEGIN:VCALENDAR', 'VERSION:2.0',
    ...events, 'END:VCALENDAR'].join('\r\n'));
  const res = {
    setHeader() {},
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; }
  };
  await handler({}, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.data.map(show => [show.url, show.tickets]), [
    [ticket,true], ['https://example.org/show',undefined], [ticket,true],
    ['https://1nemore.com/',undefined], ['https://1nemore.com/',undefined],
    ['https://example.org/sale',true],
    ...Array(7).fill([undefined,undefined])
  ]);
  assert.doesNotMatch(JSON.stringify(res.data), /backstage|reminder|client/i);
});
