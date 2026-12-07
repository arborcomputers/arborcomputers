// Update the Google rating and review count shown on the site (footer map card on every
// page, the Client Reviews intro, and llms.txt).
//
// Usage: node scripts/update-reviews.mjs <review count> [rating]
//   e.g. node scripts/update-reviews.mjs 872 4.9
//
// The site is a static export, so the numbers live in each page's HTML and in the page
// data embedded in it. This swaps only those exact spots and refuses to run if it can't
// find them, so it never edits anything else. The "850+" counters stay as they are
// (still true); change them by hand if the count passes 900.
import fs from 'node:fs';
import path from 'node:path';

const [count, rating] = process.argv.slice(2);
if (!/^\d{2,5}$/.test(count || '') || (rating && !/^[1-5]\.\d$/.test(rating))) {
  console.error('Usage: node scripts/update-reviews.mjs <review count> [rating, e.g. 4.9]');
  process.exit(1);
}

const llmsPath = 'public/llms.txt';
const llms = fs.readFileSync(llmsPath, 'utf8');
const cur = /Google rating: ([\d.]+) stars \((\d+) reviews\)/.exec(llms);
if (!cur) { console.error('Could not find the current rating in public/llms.txt'); process.exit(1); }
const [, oldRating, oldCount] = cur;
const newRating = rating || oldRating;
if (oldCount === count && oldRating === newRating) { console.log(`Already ${newRating} stars, ${count} reviews. Nothing to do.`); process.exit(0); }

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const C = esc(oldCount), R = esc(oldRating);
// [pattern, replacement] pairs: footer map card (HTML + embedded page data) and the Client Reviews intro.
const rules = [
  [new RegExp(`aria-label="${C} reviews on Google">\\(<!-- -->${C}<!-- --> reviews\\)`, 'g'), `aria-label="${count} reviews on Google">(<!-- -->${count}<!-- --> reviews)`],
  [new RegExp(`\\\\"aria-label\\\\":\\\\"${C} reviews on Google\\\\",\\\\"children\\\\":\\[\\\\"\\(\\\\",\\\\"${C}\\\\",\\\\" reviews\\)\\\\"\\]`, 'g'),
    `\\"aria-label\\":\\"${count} reviews on Google\\",\\"children\\":[\\"(\\",\\"${count}\\",\\" reviews)\\"]`],
  [new RegExp(`google-map-card-rating"><strong>${R}</strong>`, 'g'), `google-map-card-rating"><strong>${newRating}</strong>`],
  [new RegExp(`google-map-card-rating\\\\",\\\\"children\\\\":\\[\\[\\\\"\\$\\\\",\\\\"strong\\\\",null,\\{\\\\"children\\\\":\\\\"${R}\\\\"\\}`, 'g'),
    `google-map-card-rating\\",\\"children\\":[[\\"$\\",\\"strong\\",null,{\\"children\\":\\"${newRating}\\"}`],
  [new RegExp(`<!-- -->${R}<!-- --> star rating from <!-- -->${C}<!-- --> reviews on`, 'g'), `<!-- -->${newRating}<!-- --> star rating from <!-- -->${count}<!-- --> reviews on`],
  [new RegExp(`\\\\"${R}\\\\",\\\\" star rating from \\\\",${C},\\\\" reviews on`, 'g'), `\\"${newRating}\\",\\" star rating from \\",${count},\\" reviews on`],
];

const pages = fs.readdirSync('public', { recursive: true }).map(String).filter((f) => f.endsWith('.html')).map((f) => path.join('public', f));
let changed = 0, footers = 0;
for (const file of pages) {
  const before = fs.readFileSync(file, 'utf8');
  let after = before;
  for (const [re, to] of rules) after = after.replace(re, () => to);
  if (after !== before) {
    fs.writeFileSync(file, after);
    changed++;
    if (after.includes(`aria-label="${count} reviews on Google"`)) footers++;
  }
}
const left = pages.filter((f) => fs.readFileSync(f, 'utf8').includes(`${oldCount} reviews on Google`));
if (left.length) { console.error(`Old count still on: ${left.join(', ')}`); process.exit(1); }

fs.writeFileSync(llmsPath, llms
  .replace(`Google rating: ${oldRating} stars (${oldCount} reviews)`, `Google rating: ${newRating} stars (${count} reviews)`)
  .replace(`Rated ${oldRating} stars from ${oldCount} Google reviews`, `Rated ${newRating} stars from ${count} Google reviews`));

console.log(`Updated ${oldRating}★ ${oldCount} reviews -> ${newRating}★ ${count} reviews on ${changed} pages (footer card on ${footers}) and llms.txt.`);
