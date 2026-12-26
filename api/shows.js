import ICAL from 'ical.js';

const calendar = 'c_3231aec9f19573bc7ebcd3076d4b046992f6a2f10aff656b0f45f7a09fe3980d@group.calendar.google.com';
function calendarFeed() {
  const url = new URL(process.env.KOSI_SHOWS_ICAL_URL);
  const prefix = '/calendar/ical/' + encodeURIComponent(calendar) + '/';
  if (url.origin !== 'https://calendar.google.com' ||
      !url.pathname.startsWith(prefix) ||
      !/^private-[a-z0-9_-]+\/basic\.ics$/i.test(url.pathname.slice(prefix.length))) {
    throw new Error('Invalid calendar source');
  }
  return url;
}

function listing(component) {
  const get = key => component.getFirstPropertyValue(key);
  if (get('status') === 'CANCELLED' || ['PRIVATE','CONFIDENTIAL'].includes(get('class')) ||
      component.hasProperty('rrule') || component.hasProperty('recurrence-id')) return [];
  const title = String(get('summary') || '').trim();
  const privateShow = /^\[private\]/i.test(title);
  if (!privateShow && !/^\[public\]\s+/i.test(title)) return [];
  const venue = title.replace(/^\[public\]\s+/i, '').trim();
  const start = get('dtstart');
  if (!venue || !start || venue === 'Busy') return [];
  const date = start.toString().slice(0,10);
  const end = get('dtend')?.clone();
  if (end && (start.isDate || !end.hour && !end.minute && !end.second)) end.adjust(-1,0,0,0);
  const endDate = end?.toString().slice(0,10);
  if (privateShow || /\bprivate\b|invite.only/i.test(venue)) {
    const listing = {date, venue: 'Private Event'};
    if (endDate > date) listing.endDate = endDate;
    return [listing];
  }
  const show = {date, venue, location: String(get('location') || '')};
  if (endDate > date) show.endDate = endDate;
  const zone = component.getFirstProperty('dtstart').getParameter('tzid');
  if (zone && Intl.supportedValuesOf('timeZone').includes(zone)) show.timeZone = zone;
  if (show.location === 'Colombia') show.timeZone = 'America/Bogota';
  const link = String(get('description') || '').trim().match(/^https?:\/\/[^\s<>"']+$/i)?.[0];
  if (link && URL.canParse(link)) show.url = new URL(link).href;
  return [show];
}

export default async function handler(req, res) {
  try {
    const response = await fetch(calendarFeed(), {redirect: 'error', signal: AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error('Calendar unavailable');
    const root = new ICAL.Component(ICAL.parse(await response.text()));
    if (root.name !== 'vcalendar') throw new Error('Invalid calendar');
    const shows = root.getAllSubcomponents('vevent').flatMap(listing);
    res.setHeader('Cache-Control','public, max-age=60, s-maxage=300');
    res.status(200).json(shows);
  } catch {
    res.status(503).json({error:'Calendar unavailable'});
  }
}
