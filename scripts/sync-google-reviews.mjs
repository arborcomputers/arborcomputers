// Reads the live Google rating and review count for Arbor Computers and updates the site
// (via scripts/update-reviews.mjs) when they change. Run by .github/workflows/google-reviews.yml.
//
// Needs GOOGLE_PLACES_API_KEY (a Google Maps Platform key with "Places API (New)" enabled).
// GOOGLE_PLACE_ID is optional: without it the script finds the listing by name and address.
//
// Prints CHANGED=yes|no for the workflow. Exits non-zero only when Google can't be read,
// so a bad reply never changes the site.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const key = process.env.GOOGLE_PLACES_API_KEY;
if (!key) { console.error('GOOGLE_PLACES_API_KEY is not set'); process.exit(1); }
const api = 'https://places.googleapis.com/v1';
const headers = { 'X-Goog-Api-Key': key, 'content-type': 'application/json' };

async function findPlace() {
  if (process.env.GOOGLE_PLACE_ID) {
    const r = await fetch(`${api}/places/${encodeURIComponent(process.env.GOOGLE_PLACE_ID)}`, {
      headers: { ...headers, 'X-Goog-FieldMask': 'id,displayName,formattedAddress,rating,userRatingCount' },
    });
    if (!r.ok) throw new Error(`Google Places ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
  const r = await fetch(`${api}/places:searchText`, {
    method: 'POST',
    headers: { ...headers, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount' },
    body: JSON.stringify({ textQuery: 'Arbor Computers, 3201 E Eisenhower Pkwy, Ann Arbor, MI 48108' }),
  });
  if (!r.ok) throw new Error(`Google Places ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const place = ((await r.json()).places || []).find((p) => /arbor computers/i.test(p.displayName?.text || '') && /3201/.test(p.formattedAddress || ''));
  if (!place) throw new Error('Could not find the Arbor Computers listing at 3201 E Eisenhower Pkwy');
  console.log(`Tip: set GOOGLE_PLACE_ID=${place.id} to skip the search next time.`);
  return place;
}

const place = await findPlace();
const count = Number(place.userRatingCount);
const rating = Number(place.rating);
const cur = /Google rating: ([\d.]+) stars \((\d+) reviews\)/.exec(fs.readFileSync('public/llms.txt', 'utf8'));
const curCount = Number(cur?.[2]);

// Sanity checks: refuse odd data rather than publish it.
if (!Number.isInteger(count) || count < 100 || !(rating >= 1 && rating <= 5)) throw new Error(`Unexpected reply from Google: ${JSON.stringify(place)}`);
if (curCount && count < curCount - 25) throw new Error(`Google reports ${count} reviews, down from ${curCount}. Not changing the site; check the listing.`);

const r1 = rating.toFixed(1);
console.log(`Google: ${r1} stars, ${count} reviews (site shows ${cur?.[1]} stars, ${cur?.[2]} reviews)`);
const out = execFileSync('node', ['scripts/update-reviews.mjs', String(count), r1], { encoding: 'utf8' });
console.log(out.trim());
console.log(`CHANGED=${/Nothing to do/.test(out) ? 'no' : 'yes'}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${/Nothing to do/.test(out) ? 'no' : 'yes'}\nsummary=${r1} stars, ${count} reviews\n`);
