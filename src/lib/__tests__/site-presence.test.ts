import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ON_SITE_RADIUS_MI, formatMiles, locationTextOf, parseCoordText,
  readableDetails, sitePresence, storedPresence,
} from '../site-presence';

// The shop in Wayne, MI, and a point ~9 miles away in Livonia.
const SITE = { lat: 42.2814, lng: -83.3863 };
const NEARBY = { lat: 42.2820, lng: -83.3870 };   // ~0.05 mi — GPS drift
const ACROSS_TOWN = { lat: 42.3914, lng: -83.3527 }; // ~7.8 mi

test('a fix within the radius is on site', () => {
  const p = sitePresence(NEARBY, SITE);
  assert.equal(p.onSite, true);
  assert.equal(p.label, 'On site');
  assert.ok(p.miles !== null && p.miles < DEFAULT_ON_SITE_RADIUS_MI);
});

test('a fix across town is off site, and says how far', () => {
  const p = sitePresence(ACROSS_TOWN, SITE);
  assert.equal(p.onSite, false);
  assert.match(p.label, /^Off site \(\d+(\.\d)? mi away\)$/);
});

test('unknown is not off site', () => {
  // No fix from the phone.
  const noFix = sitePresence(null, SITE);
  assert.equal(noFix.onSite, null);
  assert.equal(noFix.reason, 'no_tech_fix');

  // Job address never geocoded.
  const noSite = sitePresence(NEARBY, null);
  assert.equal(noSite.onSite, null);
  assert.equal(noSite.reason, 'no_site_coords');

  // Neither is ever reported as the tech being somewhere they weren't.
  assert.notEqual(noFix.onSite, false);
  assert.notEqual(noSite.onSite, false);
});

test('0,0 is a missing value, not a location in the Atlantic', () => {
  assert.equal(sitePresence({ lat: 0, lng: 0 }, SITE).onSite, null);
  assert.equal(sitePresence(NEARBY, { lat: 0, lng: 0 }).onSite, null);
});

test('the radius is configurable', () => {
  // Off site at a quarter mile, on site if the site is a large campus.
  assert.equal(sitePresence(ACROSS_TOWN, SITE, 0.25).onSite, false);
  assert.equal(sitePresence(ACROSS_TOWN, SITE, 10).onSite, true);
});

test('a stored verdict is trusted over recomputing', () => {
  // The job address may have been edited since the check-in happened, so the
  // verdict recorded at the time wins.
  const p = storedPresence(
    { lat: ACROSS_TOWN.lat, lng: ACROSS_TOWN.lng, onSite: true, distanceMi: 0.1 },
    SITE,
  );
  assert.equal(p.onSite, true);
  assert.equal(p.label, 'On site');
});

test('an older event with no stored verdict is judged from its coordinates', () => {
  const p = storedPresence({ lat: NEARBY.lat, lng: NEARBY.lng }, SITE);
  assert.equal(p.onSite, true);
});

test('coordinates left in older prose are recovered', () => {
  assert.deepEqual(parseCoordText('42.2814, -83.3863'), { lat: 42.2814, lng: -83.3863 });
  assert.deepEqual(parseCoordText(' -83.3863 ,42.2814 '), { lat: -83.3863, lng: 42.2814 });
  // A real place name is not a coordinate pair.
  assert.equal(parseCoordText('Warren, MI'), null);
  assert.equal(parseCoordText('GPS Restricted'), null);
  assert.equal(parseCoordText(''), null);
  // Out of range values are not coordinates.
  assert.equal(parseCoordText('999.1234, -83.3863'), null);
});

test('the Location: [...] payload is lifted out of the prose', () => {
  const details = 'Arrival verified at 11:42 AM. Status: ON SITE. Location: [42.2814, -83.3863].';
  assert.equal(locationTextOf(details), '42.2814, -83.3863');
  assert.equal(locationTextOf('Job details edited.'), null);
});

test('prose shows the verdict instead of a coordinate pair', () => {
  const details = 'Arrival verified at 11:42 AM. Status: ON SITE. Location: [42.2814, -83.3863].';
  const out = readableDetails(details, sitePresence(NEARBY, SITE), null);
  assert.match(out, /Location: On site/);
  assert.doesNotMatch(out, /42\.2814/);
});

test('prose keeps a real place name when there is no verdict', () => {
  const details = 'Trip initiated at 9:30 AM. Location: [Warren, MI].';
  const out = readableDetails(details, sitePresence(null, SITE), 'Warren, MI');
  assert.match(out, /Location: Warren, MI/);
});

test('mileage formatting', () => {
  assert.equal(formatMiles(0.4), '0.4 mi');
  assert.equal(formatMiles(9.5), '9.5 mi');
  // At and above 10 the tenth is noise, so it rounds to whole miles.
  assert.equal(formatMiles(10), '10 mi');
  assert.equal(formatMiles(42.4), '42 mi');
});
