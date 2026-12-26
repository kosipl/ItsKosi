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

const states = new Set((
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT ' +
  'NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR GU VI AS MP'
).split(' '));

// A Google place can contain only the venue name, or the full postal address.
function colombiaLocation(location) {
  if (/^delirium social club$/i.test(location)) return 'Cartagena, Colombia';
  if (!/(?:^|[,\n])\s*Colombia$/i.test(location)) return '';
  const parts = location.split(/[,\n]+/).map(part => part.trim());
  parts.pop();
  if (/^bol[ií]var$/i.test(parts.at(-1))) parts.pop();
  const city = parts.pop()?.replace(/^\d{6}\s+|\s+\d{6}$/g, '');
  if (/^cartagena(?: de indias)?$/i.test(city)) return 'Cartagena, Colombia';
  return 'Colombia';
}

// Never send the raw Google Location field to the browser, even on public events.
function publicLocation(value) {
  const location = String(value || '').trim();
  const colombia = colombiaLocation(location);
  if (colombia) return colombia;
  const parts = location.split(/[,\n]+/).map(part => part.trim()).filter(Boolean);
  if (/^(?:USA|US|United States(?: of America)?)$/i.test(parts.at(-1))) parts.pop();
  const region = parts.pop()?.match(/^([A-Za-z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/);
  const state = region?.[1].toUpperCase();
  const city = parts.pop();
  if (!states.has(state) || !city || city.length > 60) return '';
  if (!/^\p{L}[\p{L}\p{M}.'’ -]*$/u.test(city)) return '';
  if (/\b(?:street|avenue|road|drive|suite|unit|apt|floor|building|boulevard|lane|highway|zip|box)\b/i.test(city)) return '';
  if (/\b(?:st|ave|rd|dr|blvd|ln|hwy|ct|pl|pkwy|ter|way|ste|bldg|fl|cir|trl|nw|sw|ne|se)\.?$/i.test(city)) return '';
  return city + ', ' + state;
}

// Venue-only locations need an approved city. Keep the lookup on the server.
function privateLocation(value) {
  const key = String(value || '').trim().toLowerCase();
  if (!key) return '';
  let location = value;
  if (process.env.KOSI_SHOW_CITIES) {
    try {
      const cities = JSON.parse(process.env.KOSI_SHOW_CITIES);
      if (Object.hasOwn(cities, key)) location = cities[key];
    } catch {
      // An invalid lookup must not take down the rest of the schedule.
    }
  }
  const cityState = publicLocation(location);
  return cityState.includes(', ') ? cityState : '';
}

// Only an explicitly labeled line may publish a link alongside personal notes.
// Preserve existing listings whose entire description is a single URL.
function publicLink(description) {
  const notes = String(description || '').trim();
  const lines = notes.split(/\r?\n|<br\s*\/?>|<\/?(?:div|p)>/i);
  const labeled = lines.map(line => line.trim().match(/^(tickets?|details):\s*(.+)$/i)).filter(Boolean);
  if (labeled.length > 1) return {};
  const [entry] = labeled;
  const value = (entry ? entry[2] : notes)
    .replace(/<br\s*\/?>|<\/?(?:div|p|span)(?:\s[^>]*)?>/gi, '\n').trim();
  // Calendar sometimes wraps a pasted URL in an HTML anchor.
  const anchor = value.match(/^<a\s+[^>]*?\bhref=["']([^"']+)["'][^>]*>[^<>]*<\/a>$/i);
  let link = anchor ? anchor[1].replace(/&amp;/gi, '&') : value;
  // Calendar may export only the visible domain of an auto-linked address.
  // Match the whole value, never search for domains inside personal notes.
  if (/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?:[/?#][^\s<>"']*)?$/i.test(link)) {
    link = 'https://' + link;
  }
  if (!/^https?:\/\/[^\s<>"']+$/i.test(link) || !URL.canParse(link)) return {};
  const url = new URL(link);
  if (url.username || url.password) return {};
  return /^tickets?$/i.test(entry?.[1])
    ? {url: url.href, tickets: true}
    : {url: url.href};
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
    const city = privateLocation(get('location'));
    if (city) listing.location = city;
    if (endDate > date) listing.endDate = endDate;
    return [listing];
  }
  const show = {date, venue, location: publicLocation(get('location'))};
  if (endDate > date) show.endDate = endDate;
  const zone = component.getFirstProperty('dtstart').getParameter('tzid');
  if (zone && Intl.supportedValuesOf('timeZone').includes(zone)) show.timeZone = zone;
  if (show.location === 'Colombia' || show.location.endsWith(', Colombia')) show.timeZone = 'America/Bogota';
  return [{...show, ...publicLink(get('description'))}];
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
